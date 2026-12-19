// Consent governance. Deterministic and server-side:
// - consent is stored per (subject, purpose, field); there is no bundled "accept all" state;
// - granting and withdrawing use the same call and the same permission;
// - every change appends to the tenant's hash-chained consent log in the same transaction as the state change;
// - check() allows an operation only if every required field is currently granted for that purpose.
import { withTenant } from '../../db/context.js';
import { getOrCreateSubject, findSubject } from '../subjects/subjects.js';
import { AppError, notFound, conflict, validationError } from '../../utils/errors.js';

export function createConsentService({ pool, audit }) {
  async function definePurpose(ctx, p) {
    return withTenant(pool, ctx.tenant.id, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO consent_purposes (tenant_id, key, name, description, fields, notice_version) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (tenant_id, key) DO NOTHING RETURNING id, key, name, description, fields, notice_version, created_at`,
        [ctx.tenant.id, p.key, p.name, p.description, p.fields, p.notice_version],
      );
      if (!rows[0]) throw conflict('A purpose with this key already exists');
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'consent.purpose_defined', target: { type: 'consent_purpose', id: rows[0].id }, details: { key: p.key, fields: p.fields, notice_version: p.notice_version } });
      return rows[0];
    });
  }

  const listPurposes = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    'SELECT id, key, name, description, fields, notice_version, created_at FROM consent_purposes WHERE tenant_id = $1 ORDER BY key', [tenantId],
  )).rows);

  async function purposeByKey(c, tenantId, key) {
    const { rows } = await c.query('SELECT id, key, fields, notice_version FROM consent_purposes WHERE tenant_id = $1 AND key = $2', [tenantId, key]);
    return rows[0] ?? null;
  }

  // changes: { fields: { phone: true, name: false }, notice_version, context }
  // actor: { type: 'user'|'service', id }
  async function setConsent(tenantId, actor, subjectRef, purposeKey, { fields, notice_version: noticeVersion, context = {} }) {
    return withTenant(pool, tenantId, async (c) => {
      const purpose = await purposeByKey(c, tenantId, purposeKey);
      if (!purpose) throw notFound('Unknown consent purpose');
      const unknown = Object.keys(fields).filter((f) => !purpose.fields.includes(f));
      if (unknown.length) throw validationError(unknown.map((f) => ({ in: 'body', path: `fields.${f}`, message: `field is not part of purpose ${purposeKey}` })));
      const granting = Object.entries(fields).some(([, v]) => v === true);
      if (granting && noticeVersion !== purpose.notice_version) {
        throw new AppError(409, 'stale_notice', `Consent can only be granted against the current notice (${purpose.notice_version})`);
      }
      const subject = await getOrCreateSubject(c, tenantId, subjectRef);
      if (subject.erased_at) throw conflict('Subject has been erased');

      // Serialise all consent changes for this subject (covers first-time inserts, which row locks cannot),
      // so the state read below is the state the change applies to.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('wimd.consent:' || $1::text, 0))", [subject.id]);
      const { rows: current } = await c.query(
        'SELECT field, granted FROM consent_records WHERE subject_id = $1 AND purpose_id = $2', [subject.id, purpose.id],
      );
      const state = new Map(current.map((r) => [r.field, r.granted]));
      const toGrant = Object.entries(fields).filter(([f, v]) => v === true && state.get(f) !== true).map(([f]) => f).sort();
      const toWithdraw = Object.entries(fields).filter(([f, v]) => v === false && state.get(f) === true).map(([f]) => f).sort();

      const events = [];
      for (const [action, list] of [['consent.granted', toGrant], ['consent.withdrawn', toWithdraw]]) {
        if (!list.length) continue;
        const ev = await audit.append(c, {
          tenantId, chainKind: 'consent', actor, action,
          target: { type: 'data_subject', id: subject.id },
          details: { purpose: purposeKey, fields: list, notice_version: noticeVersion ?? purpose.notice_version, context },
        });
        for (const f of list) {
          await c.query(
            `INSERT INTO consent_records (tenant_id, subject_id, purpose_id, field, granted, notice_version, last_event_seq, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7, now())
             ON CONFLICT (subject_id, purpose_id, field) DO UPDATE SET granted = EXCLUDED.granted, notice_version = EXCLUDED.notice_version,
               last_event_seq = EXCLUDED.last_event_seq, updated_at = now()`,
            [tenantId, subject.id, purpose.id, f, action === 'consent.granted', noticeVersion ?? purpose.notice_version, ev.seq],
          );
        }
        events.push({ action, fields: list, seq: ev.seq });
      }
      return { subject_ref: subjectRef, purpose: purposeKey, changes: events, consents: await stateFor(c, tenantId, subject.id) };
    });
  }

  async function stateFor(c, tenantId, subjectId) {
    const { rows } = await c.query(
      `SELECT p.key AS purpose, f.field, coalesce(r.granted, false) AS granted, r.notice_version, r.updated_at
       FROM consent_purposes p CROSS JOIN LATERAL unnest(p.fields) AS f(field)
       LEFT JOIN consent_records r ON r.purpose_id = p.id AND r.subject_id = $2 AND r.field = f.field
       WHERE p.tenant_id = $1 ORDER BY p.key, f.field`, [tenantId, subjectId],
    );
    const out = {};
    for (const r of rows) {
      out[r.purpose] ??= {};
      out[r.purpose][r.field] = { granted: r.granted, notice_version: r.notice_version ?? null, updated_at: r.updated_at ?? null };
    }
    return out;
  }

  async function getConsents(tenantId, subjectRef) {
    return withTenant(pool, tenantId, async (c) => {
      const subject = await findSubject(c, tenantId, subjectRef);
      if (!subject) throw notFound('Unknown subject');
      return { subject_ref: subjectRef, consents: await stateFor(c, tenantId, subject.id) };
    });
  }

  async function history(tenantId, subjectRef) {
    return withTenant(pool, tenantId, async (c) => {
      const subject = await findSubject(c, tenantId, subjectRef);
      if (!subject) throw notFound('Unknown subject');
      const events = await audit.list(c, tenantId, { targetId: subject.id, limit: 1000 }, 'consent');
      return { subject_ref: subjectRef, events };
    });
  }

  // Enforcement decision. Denies on any doubt: unknown purpose, unknown subject, erased subject, or any field not granted.
  async function check(tenantId, { subject_ref: subjectRef, purpose: purposeKey, fields, operation }) {
    return withTenant(pool, tenantId, async (c) => {
      const purpose = await purposeByKey(c, tenantId, purposeKey);
      const subject = await findSubject(c, tenantId, subjectRef);
      let allowed = false;
      let reason;
      let missing = [...fields];
      if (!purpose) reason = 'unknown_purpose';
      else if (fields.some((f) => !purpose.fields.includes(f))) reason = 'field_not_in_purpose';
      else if (!subject) reason = 'no_consent_recorded';
      else if (subject.erased_at) reason = 'subject_erased';
      else {
        const { rows } = await c.query(
          'SELECT field FROM consent_records WHERE subject_id = $1 AND purpose_id = $2 AND granted AND field = ANY($3)', [subject.id, purpose.id, fields],
        );
        const granted = new Set(rows.map((r) => r.field));
        missing = fields.filter((f) => !granted.has(f));
        allowed = missing.length === 0;
        reason = allowed ? 'all_fields_granted' : 'consent_not_granted';
      }
      if (allowed) missing = [];
      const { rows: [d] } = await c.query(
        `INSERT INTO consent_decisions (tenant_id, subject_id, purpose_key, fields, allowed, reason, operation)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, decided_at`,
        [tenantId, subject?.id ?? null, purposeKey, fields, allowed, reason, operation ?? null],
      );
      return { allowed, reason, missing_fields: missing, decision_id: d.id, decided_at: d.decided_at };
    });
  }

  const decisions = (tenantId, limit) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT d.id, s.external_ref AS subject_ref, d.purpose_key, d.fields, d.allowed, d.reason, d.operation, d.decided_at
     FROM consent_decisions d LEFT JOIN data_subjects s ON s.id = d.subject_id
     WHERE d.tenant_id = $1 ORDER BY d.decided_at DESC LIMIT $2`, [tenantId, limit],
  )).rows);

  return { definePurpose, listPurposes, setConsent, getConsents, history, check, decisions };
}

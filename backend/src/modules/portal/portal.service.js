// User panel (D55): the seed app's own customers sign in, see the data the shop holds about them, ask for it to be
// deleted, and read simulated emails (breach notices, request updates) in the panel. Nothing is emailed for real.
//
// Sign-in is simulated: a 6-digit code is shown on screen instead of being sent. Codes and session tokens are stored
// as SHA-256 digests; a code lasts 10 minutes and allows 5 attempts; a session lasts 30 minutes.
// A customer is identified only when exactly one seed user has that email (no guessing on shared emails).
import { randomInt } from 'node:crypto';
import { withSystem, withTenant } from '../../db/context.js';
import { newToken, tokenHash, safeEqual } from '../../utils/tokens.js';
import { getOrCreateSubject } from '../subjects/subjects.js';
import { summarise } from '../lineage/lineage.service.js';
import { AppError, conflict, notFound, unauthorized } from '../../utils/errors.js';

const CODE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 30 * 60_000;
const MAX_ATTEMPTS = 5;
const RESPONSE_DAYS = 90; // DPDP Rules 2025: requests answered within 90 days (PIB explainer)
export const PORTAL_COOKIE = 'wimd_portal';
const CONFIRMED = new Set(['CONFIRMED', 'CONTAINMENT']);

const mask = (email) => email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => `${a}${'•'.repeat(Math.min(6, b.length))}${c}`);

export function createPortalService({ pool, audit, lineage, deletion, onChange = () => {}, noticeWriter = null }) {
  // The space that owns the seed app. There is at most one (integrations.kind is unique).
  async function seedTenant() {
    const row = await withSystem(pool, async (c) => (await c.query("SELECT tenant_id FROM integrations WHERE kind = 'seed_app'")).rows[0]);
    if (!row) throw new AppError(503, 'seed_not_connected', 'The shop is not connected yet');
    return row.tenant_id;
  }

  async function start({ email }) {
    const tenantId = await seedTenant();
    const refs = lineage.adapter().refsByEmail(email);
    if (refs.length !== 1) {
      // Simulation note: saying "not found" reveals whether an email is a customer. Acceptable for synthetic data only.
      throw new AppError(404, 'customer_not_found', refs.length ? 'This email belongs to more than one account; contact the shop' : 'No shop customer has this email');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await withTenant(pool, tenantId, async (c) => {
      const s = await getOrCreateSubject(c, tenantId, refs[0]);
      await c.query('UPDATE portal_codes SET used_at = now() WHERE subject_id = $1 AND used_at IS NULL', [s.id]);
      await c.query('INSERT INTO portal_codes (tenant_id, subject_id, code_hash, expires_at) VALUES ($1,$2,$3,$4)',
        [tenantId, s.id, tokenHash(code), new Date(Date.now() + CODE_TTL_MS)]);
    });
    return { simulated: true, sent_to: mask(email.trim().toLowerCase()), code, expires_in_seconds: CODE_TTL_MS / 1000 };
  }

  async function verify({ email, code }) {
    const tenantId = await seedTenant();
    const refs = lineage.adapter().refsByEmail(email);
    if (refs.length !== 1) throw unauthorized('Code is wrong or expired');
    // A wrong code must still count as an attempt, so the outcome is decided after the transaction commits.
    const out = await withTenant(pool, tenantId, async (c) => {
      const s = await getOrCreateSubject(c, tenantId, refs[0]);
      const row = (await c.query('SELECT * FROM portal_codes WHERE subject_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [s.id])).rows[0];
      if (!row || row.attempts >= MAX_ATTEMPTS) return null;
      if (!safeEqual(tokenHash(code).toString('hex'), Buffer.from(row.code_hash).toString('hex'))) {
        await c.query('UPDATE portal_codes SET attempts = attempts + 1 WHERE id = $1', [row.id]);
        return null;
      }
      await c.query('UPDATE portal_codes SET used_at = now() WHERE id = $1', [row.id]);
      const token = newToken('wimd_ps_'); const csrf = newToken();
      await c.query('INSERT INTO portal_sessions (token_hash, tenant_id, subject_id, csrf_hash, expires_at) VALUES ($1,$2,$3,$4,$5)',
        [tokenHash(token), tenantId, s.id, tokenHash(csrf), new Date(Date.now() + SESSION_TTL_MS)]);
      await audit.append(c, { tenantId, actor: { type: 'subject', id: s.id }, action: 'portal.signed_in', target: { type: 'data_subject', id: s.id }, details: { method: 'email_code_simulated' } });
      return { token, csrf, max_age_ms: SESSION_TTL_MS };
    });
    if (!out) throw unauthorized('Code is wrong or expired');
    return out;
  }

  async function resolve(token) {
    if (!token) return null;
    const row = await withSystem(pool, async (c) => (await c.query(
      'SELECT tenant_id, subject_id, csrf_hash FROM portal_sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()', [tokenHash(token)])).rows[0]);
    if (!row) return null;
    const ref = await withTenant(pool, row.tenant_id, async (c) => (await c.query('SELECT external_ref FROM data_subjects WHERE id = $1', [row.subject_id])).rows[0]?.external_ref);
    return ref ? { tenantId: row.tenant_id, subjectId: row.subject_id, ref, csrfHash: Buffer.from(row.csrf_hash).toString('hex') } : null;
  }
  const checkCsrf = (portal, csrf) => safeEqual(tokenHash(csrf ?? '').toString('hex'), portal.csrfHash);

  // A reloaded panel page has lost its in-memory CSRF token; /portal/me hands out a fresh one (SameSite=Strict
  // keeps other sites from reading it).
  async function rotateCsrf(token) {
    const csrf = newToken();
    await withSystem(pool, (c) => c.query('UPDATE portal_sessions SET csrf_hash = $2 WHERE token_hash = $1', [tokenHash(token), tokenHash(csrf)]));
    return csrf;
  }

  async function logout(token) {
    await withSystem(pool, (c) => c.query('UPDATE portal_sessions SET revoked_at = now() WHERE token_hash = $1', [tokenHash(token)]));
  }

  async function me(p) {
    const a = lineage.adapter();
    const records = a.ownRecords(p.ref);
    const identity = a.resolveIdentity(p.ref);
    const places = identity ? summarise(a.discover(identity)) : null;
    return withTenant(pool, p.tenantId, async (c) => ({
      simulated_sign_in: true,
      ref: p.ref,
      ...records,
      stored_in: places ? { total: places.total, places: places.assets_with_data } : null,
      requests: (await c.query(
        'SELECT id, kind, status, reason, decision_note, due_at, created_at, decided_at FROM subject_requests WHERE subject_id = $1 ORDER BY created_at DESC', [p.subjectId])).rows,
      messages: (await c.query(
        'SELECT id, kind, subject_line, body, simulated, read_at, created_at FROM subject_messages WHERE subject_id = $1 ORDER BY created_at DESC LIMIT 100', [p.subjectId])).rows,
    }));
  }

  // D61: everything the shop holds about this person, as one JSON file (right to access). Audited, counts only.
  async function exportMine(p) {
    const base = await me(p);
    const a = lineage.adapter();
    const identity = a.resolveIdentity(p.ref);
    const found = identity ? a.discover(identity) : {};
    return withTenant(pool, p.tenantId, async (c) => {
      const accesses = (await c.query(
        `SELECT type, actor_id, actor_verified, occurred_at FROM ingested_events WHERE tenant_id = $1 AND (payload->>'subject_ref' = $2 OR payload->'record_ids' ? $2)
         ORDER BY occurred_at DESC LIMIT 500`, [p.tenantId, p.ref])).rows;
      await audit.append(c, { tenantId: p.tenantId, actor: { type: 'subject', id: p.subjectId }, action: 'subject.data_exported', target: { type: 'data_subject', id: p.subjectId },
        details: { orders: base.orders.length, tickets: base.tickets.length, accesses: accesses.length } });
      const { csrf_token: _c, simulated_sign_in: _s, ...rest } = base;
      return {
        format: 'wimd-subject-export-v1', exported_at: new Date().toISOString(), customer_id: p.ref,
        note: 'Everything the demo shop (seed app) stores about you, as found by Where is my Data. Copies outside the shop are not covered.',
        ...rest,
        storage_places: Object.entries(found).map(([key, v]) => ({ key, records_found: v.found ?? 0, uncertain_matches: v.uncertain ?? 0, error: v.error ?? null })),
        who_accessed_your_data: accesses.map((x) => ({ what: x.type, staff_id: x.actor_id, staff_id_verified: x.actor_verified, at: x.occurred_at })),
      };
    });
  }

  async function requestDeletion(p, { reason }) {
    const r = await withTenant(pool, p.tenantId, async (c) => {
      let row;
      try {
        row = (await c.query(
          "INSERT INTO subject_requests (tenant_id, subject_id, kind, reason, due_at) VALUES ($1,$2,'deletion',$3, now() + make_interval(days => $4)) RETURNING *",
          [p.tenantId, p.subjectId, reason ?? null, RESPONSE_DAYS])).rows[0];
      } catch (err) { if (err.code === '23505') throw conflict('You already have an open deletion request'); throw err; }
      await audit.append(c, { tenantId: p.tenantId, actor: { type: 'subject', id: p.subjectId }, action: 'subject_request.created', target: { type: 'subject_request', id: row.id }, details: { kind: 'deletion' } });
      return row;
    });
    onChange(p.tenantId);
    return r;
  }

  async function withdraw(p, id) {
    return withTenant(pool, p.tenantId, async (c) => {
      const row = (await c.query("UPDATE subject_requests SET status = 'withdrawn', decided_at = now() WHERE id = $1 AND subject_id = $2 AND status = 'pending' RETURNING id", [id, p.subjectId])).rows[0];
      if (!row) throw notFound('No open request to withdraw');
      await audit.append(c, { tenantId: p.tenantId, actor: { type: 'subject', id: p.subjectId }, action: 'subject_request.withdrawn', target: { type: 'subject_request', id }, details: {} });
      onChange(p.tenantId);
      return { withdrawn: true };
    });
  }

  const markRead = (p, id) => withTenant(pool, p.tenantId, async (c) => {
    await c.query('UPDATE subject_messages SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND subject_id = $2', [id, p.subjectId]);
    return { read: true };
  });

  // ── admin side ──
  const listRequests = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT r.id, s.external_ref AS subject_ref, r.kind, r.status, r.reason, r.decision_note, r.due_at, r.created_at, r.decided_at, r.deletion_request_id
     FROM subject_requests r JOIN data_subjects s ON s.id = r.subject_id WHERE r.tenant_id = $1 ORDER BY (r.status = 'pending') DESC, r.created_at DESC LIMIT 200`, [tenantId])).rows);

  async function message(c, tenantId, subjectId, { kind, subjectLine, body, incidentId = null, sentBy = null }) {
    return (await c.query(
      `INSERT INTO subject_messages (tenant_id, subject_id, incident_id, kind, subject_line, body, sent_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT DO NOTHING RETURNING id`, [tenantId, subjectId, incidentId, kind, subjectLine, body, sentBy])).rowCount;
  }

  async function decide(ctx, id, { decision, note, confirm }) {
    const tenantId = ctx.tenant.id;
    const req = await withTenant(pool, tenantId, async (c) => (await c.query(
      'SELECT r.*, s.external_ref FROM subject_requests r JOIN data_subjects s ON s.id = r.subject_id WHERE r.tenant_id = $1 AND r.id = $2', [tenantId, id])).rows[0]);
    if (!req) throw notFound('Request not found');
    if (req.status !== 'pending') throw conflict(`This request is already ${req.status}`);
    let deletionResult = null;
    if (decision === 'approve') {
      if (confirm !== req.external_ref) throw new AppError(422, 'confirmation_mismatch', 'Type the person\'s id exactly to confirm');
      deletionResult = await deletion.deleteSubject(ctx, req.external_ref, { confirm });
    } else if (!note) throw new AppError(422, 'validation_failed', 'Give the person a reason for the rejection', [{ in: 'body', path: 'note', message: 'required' }]);
    const status = decision === 'approve' ? deletionResult.status : 'rejected';
    await withTenant(pool, tenantId, async (c) => {
      await c.query('UPDATE subject_requests SET status = $3, decision_note = $4, decided_by = $5, decided_at = now(), deletion_request_id = $6 WHERE tenant_id = $1 AND id = $2',
        [tenantId, id, status, note ?? null, ctx.user.id, deletionResult?.id ?? null]);
      const body = decision === 'approve'
        ? `Your request to delete your data was completed on ${new Date().toLocaleDateString('en-IN')}.\n\n`
          + `We removed your personal details from every place the shop keeps them: ${deletionResult.results.filter((x) => x.found_before > 0).map((x) => x.name).join(', ') || 'no records were left'}. `
          + `Your past orders are kept without your address and phone so the shop's accounts stay correct.`
          + (status === 'completed' ? '' : '\n\nSome places could not be confirmed clean and are being looked at.')
          + (note ? `\n\nNote from the shop: ${note}` : '')
        : `Your request to delete your data was not carried out.\n\nReason: ${note}\n\nYou can reply through this panel or raise a complaint.`;
      await message(c, tenantId, req.subject_id, { kind: 'request_update', subjectLine: decision === 'approve' ? 'Your data has been deleted' : 'Your deletion request', body, sentBy: ctx.user.id });
      await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'subject_request.decided', target: { type: 'subject_request', id }, details: { decision, status } });
    });
    onChange(tenantId);
    return { id, status, deletion: deletionResult && { id: deletionResult.id, status: deletionResult.status } };
  }

  // Simulated breach emails to everyone affected by a confirmed incident. Each person gets one notice per incident.
  // useAi: word the notice with the LLM (D60). The template is written once per incident from the incident's own
  // fields and filled per person here; if the AI fails or breaks the template rules, the fixed wording is used.
  async function notifyAffected(ctx, incidentId, { useAi = false } = {}) {
    const tenantId = ctx.tenant.id;
    let template = null;
    if (useAi && noticeWriter) {
      const pre = await withTenant(pool, tenantId, async (c) => (await c.query('SELECT title, detection_reason, status, record_count FROM incidents WHERE tenant_id = $1 AND id = $2', [tenantId, incidentId])).rows[0]);
      if (pre && (CONFIRMED.has(pre.status) || pre.status === 'RESOLVED')) template = await noticeWriter(pre).catch(() => null);
    }
    const out = await withTenant(pool, tenantId, async (c) => {
      const i = (await c.query('SELECT * FROM incidents WHERE tenant_id = $1 AND id = $2', [tenantId, incidentId])).rows[0];
      if (!i) throw notFound('Incident not found');
      const wasConfirmed = CONFIRMED.has(i.status)
        || (i.status === 'RESOLVED' && (await c.query("SELECT 1 FROM incident_history WHERE incident_id = $1 AND to_status = 'CONFIRMED'", [incidentId])).rowCount > 0);
      if (!wasConfirmed) throw new AppError(409, 'incident_not_confirmed', 'Confirm the incident before telling people about it');
      const people = (await c.query('SELECT subject_ref, fields FROM incident_affected_subjects WHERE incident_id = $1 ORDER BY subject_ref', [incidentId])).rows;
      const when = `${new Date(i.first_seen).toLocaleString('en-IN')} and ${new Date(i.last_seen).toLocaleString('en-IN')}`;
      let sent = 0;
      for (const p of people) {
        const s = await getOrCreateSubject(c, tenantId, p.subject_ref);
        const fields = p.fields.length ? p.fields.join(', ') : 'account details';
        const body = template ? template.body.replaceAll('{{fields}}', fields).replaceAll('{{when}}', `between ${when}`) : `We are writing to tell you about an incident involving your personal data.\n\n`
          + `What happened: ${i.title}. ${i.detection_reason}.\n`
          + `When: between ${when}.\n`
          + `What data of yours was involved: ${fields}.\n`
          + `Likely impact: someone who should not have had it may have seen or copied this data. Be careful with unexpected calls, messages or emails that mention it.\n`
          + `What we have done: the activity was investigated and confirmed by our team${i.status === 'CONTAINMENT' || i.status === 'RESOLVED' ? ', and steps were taken to contain it' : ''}.\n`
          + `What you can do: check which data we hold about you in this panel, and ask us to delete it if you want.\n`
          + `Contact: reply through this panel.`;
        sent += await message(c, tenantId, s.id, { kind: 'breach_notice', incidentId, subjectLine: template?.subject_line || 'Important: an incident involving your personal data', body, sentBy: ctx.user.id });
      }
      await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'incident.people_notified', target: { type: 'incident', id: incidentId },
        details: { simulated: true, affected: people.length, sent, wording: template ? 'ai' : 'fixed' } });
      return { simulated: true, affected: people.length, sent, already_notified: people.length - sent, wording: template ? 'ai' : 'fixed' };
    });
    onChange(tenantId);
    return out;
  }

  const notificationCount = (tenantId, incidentId) => withTenant(pool, tenantId, async (c) => (await c.query(
    "SELECT count(*)::int AS sent, count(read_at)::int AS read FROM subject_messages WHERE tenant_id = $1 AND incident_id = $2 AND kind = 'breach_notice'", [tenantId, incidentId])).rows[0]);

  return { start, verify, resolve, checkCsrf, rotateCsrf, logout, me, exportMine, requestDeletion, withdraw, markRead, listRequests, decide, notifyAffected, notificationCount };
}

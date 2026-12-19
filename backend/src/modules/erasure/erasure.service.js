// Erasure workflow: request → identity verification → plan (discovery, dependencies, legal hold) → execute →
// per-storage verification → signed certificate. All decisions here are deterministic code, never AI.
//
// Safety properties:
// - only strong matches (subject id, exact email, normalised phone in the subject's own records) are changed;
//   uncertain matches are listed in the plan and certificate and never processed;
// - execution holds a session advisory lock per request, so two executions cannot interleave;
// - each storage action is idempotent (it re-reads current state), so a failed or interrupted run can be retried;
// - raw identifiers are kept only until the certificate is issued, then replaced by SHA-256 digests.
import { createHash } from 'node:crypto';
import { withTenant } from '../../db/context.js';
import { canonicalJson } from '../audit/chain.js';
import { getOrCreateSubject } from '../subjects/subjects.js';
import { SEED_ASSETS, SEED_LINEAGE } from '../../adapters/seed/manifest.js';
import { pseudonymFor } from '../../adapters/seed/seedAdapter.js';
import { seedNotRegistered, summarise, identifierTypes } from '../lineage/lineage.service.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';

export const CERTIFICATE_DOMAIN = 'wimd-doc-erasure-certificate-v1';
export const IDENTITY_METHODS = ['email_otp_simulated', 'staff_document_check', 'account_session', 'retention_schedule'];

const sha = (s) => createHash('sha256').update(s).digest('hex');
const badState = (status, expected) => new AppError(409, 'invalid_state', `Request is ${status}; expected ${expected}`);

// Assets whose rows are referenced by other assets are anonymised, never deleted (derived from verified lineage).
const DEPENDENCIES = SEED_LINEAGE.filter(([, , rel]) => rel === 'foreign_key')
  .map(([from, to, , evidence]) => ({ asset: from, referenced_by: to, evidence, consequence: 'anonymise in place; keep primary key' }));

const LIMITATIONS = [
  'Only the storage locations registered for the seed app were processed. No other system, copy or backup is covered.',
  'No third-party system was contacted, so no third-party erasure is claimed.',
  'The subject id is kept as the record key in users, orders, the order export and the registered backup, so that order records stay valid; all personal fields there are removed.',
  'Log lines and analytics events are kept with a pseudonymous id (decision D7) so security evidence and aggregate counts survive.',
  'Records that matched only by name, or by a phone number on another account, were reported as uncertain and not changed.',
];

export function createErasureService({ pool, audit, signer, lineage, now = () => new Date() }) {
  const actorOf = (ctx) => (ctx.user ? { type: 'user', id: ctx.user.id } : { type: 'system', id: ctx.system ?? 'retention' });

  async function load(c, tenantId, id, { lock = false } = {}) {
    const { rows } = await c.query(`SELECT * FROM erasure_requests WHERE tenant_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`, [tenantId, id]);
    if (!rows[0]) throw notFound('Erasure request not found');
    return rows[0];
  }

  // ── 1. create ──
  async function create(ctx, { subject_ref: subjectRef, kind = 'on_demand' }) {
    const tenantId = ctx.tenant.id;
    const identity = await resolveRegistered(tenantId, subjectRef);
    if (!identity) throw notFound('Subject not found in the seed app');
    return withTenant(pool, tenantId, async (c) => {
      const subject = await getOrCreateSubject(c, tenantId, subjectRef);
      if (subject.erased_at) throw conflict('Subject has already been erased');
      let row;
      try {
        row = (await c.query(
          `INSERT INTO erasure_requests (tenant_id, subject_id, kind, status, requested_by) VALUES ($1,$2,$3,'received',$4) RETURNING *`,
          [tenantId, subject.id, kind, ctx.user?.id ?? null],
        )).rows[0];
      } catch (err) {
        if (err.code === '23505') throw conflict('An erasure request for this subject is already open');
        throw err;
      }
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.requested', target: { type: 'erasure_request', id: row.id }, details: { subject_id: subject.id, kind } });
      return view(row, subject);
    });
  }

  async function resolveRegistered(tenantId, subjectRef) {
    await withTenant(pool, tenantId, async (c) => { if (!(await lineage.integrationFor(c, tenantId))) throw seedNotRegistered(); });
    return lineage.adapter().resolveIdentity(subjectRef);
  }

  // ── 2. identity verification ──
  async function verifyIdentity(ctx, id, { method, note }) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      const r = await load(c, tenantId, id, { lock: true });
      if (r.status !== 'received') throw badState(r.status, 'received');
      const row = (await c.query(
        "UPDATE erasure_requests SET status = 'identity_verified', identity_method = $3, identity_note = $4 WHERE tenant_id = $1 AND id = $2 RETURNING *",
        [tenantId, id, method, note ?? null],
      )).rows[0];
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.identity_verified', target: { type: 'erasure_request', id }, details: { method, simulated: method === 'email_otp_simulated' } });
      return view(row);
    });
  }

  // ── 3. plan: legal hold, discovery, dependencies ──
  async function plan(ctx, id) {
    const tenantId = ctx.tenant.id;
    const pre = await withTenant(pool, tenantId, async (c) => {
      const r = await load(c, tenantId, id);
      if (!['identity_verified', 'planned'].includes(r.status)) throw badState(r.status, 'identity_verified');
      const subject = (await c.query('SELECT * FROM data_subjects WHERE id = $1', [r.subject_id])).rows[0];
      return { r, subject };
    });
    if (pre.subject.legal_hold) return block(ctx, id, 'legal_hold');

    const a = lineage.adapter();
    const identity = a.resolveIdentity(pre.subject.external_ref);
    if (!identity) throw notFound('Subject no longer exists in the seed app');
    const found = a.discover(identity);
    const summary = summarise(found);

    return withTenant(pool, tenantId, async (c) => {
      const r = await load(c, tenantId, id, { lock: true });
      if (!['identity_verified', 'planned'].includes(r.status)) throw badState(r.status, 'identity_verified');
      const assets = await lineage.assetsByKey(c, tenantId);
      const actions = [];
      for (const def of SEED_ASSETS) {
        const f = found[def.key];
        const asset = assets.get(def.key);
        await c.query(
          `INSERT INTO erasure_actions (tenant_id, request_id, asset_id, strategy, planned_count, details) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (request_id, asset_id) DO UPDATE SET planned_count = EXCLUDED.planned_count, details = EXCLUDED.details
           WHERE erasure_actions.outcome = 'pending'`,
          [tenantId, id, asset.id, def.erasure_strategy, f.found ?? 0, { uncertain: f.uncertain ?? 0, discovery_error: f.error ?? null, locators: f.locators ?? [] }],
        );
        actions.push({ asset: def.key, planned: f.found ?? 0, uncertain: f.uncertain ?? 0, discovery_error: f.error ?? null });
      }
      const planBody = {
        identifiers_used: identifierTypes(identity), total: summary.total, uncertain: summary.uncertain,
        assets_with_data: summary.assets_with_data, assets_with_errors: summary.assets_with_errors,
        dependencies: DEPENDENCIES, retention: { legal_hold: false }, actions,
      };
      const row = (await c.query(
        "UPDATE erasure_requests SET status = 'planned', plan = $3, identifiers = $4 WHERE tenant_id = $1 AND id = $2 RETURNING *",
        [tenantId, id, planBody, identity],
      )).rows[0];
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.planned', target: { type: 'erasure_request', id },
        details: { total: summary.total, uncertain: summary.uncertain, assets_with_data: summary.assets_with_data } });
      return view(row);
    });
  }

  async function block(ctx, id, reason) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      const row = (await c.query("UPDATE erasure_requests SET status = 'blocked', blocked_reason = $3 WHERE tenant_id = $1 AND id = $2 RETURNING *", [tenantId, id, reason])).rows[0];
      await c.query("UPDATE erasure_actions SET outcome = 'skipped_hold' WHERE request_id = $1 AND outcome = 'pending'", [id]);
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.blocked', target: { type: 'erasure_request', id }, details: { reason } });
      return view(row);
    });
  }

  // ── 4. execute (resumable) and 5. verify ──
  async function execute(ctx, id) {
    const tenantId = ctx.tenant.id;
    const lockClient = await pool.connect();
    let locked = false;
    try {
      locked = (await lockClient.query("SELECT pg_try_advisory_lock(hashtextextended('wimd.erasure:' || $1::text, 0)) AS ok", [id])).rows[0].ok;
      if (!locked) throw new AppError(409, 'erasure_in_progress', 'This erasure is already being executed');

      const { r, subject } = await withTenant(pool, tenantId, async (c) => {
        const req = await load(c, tenantId, id, { lock: true });
        if (!['planned', 'executing', 'completed_with_exceptions'].includes(req.status)) throw badState(req.status, 'planned');
        if (await certificateRow(c, tenantId, id)) throw conflict('A certificate has already been issued for this request');
        return { r: req, subject: (await c.query('SELECT * FROM data_subjects WHERE id = $1', [req.subject_id])).rows[0] };
      });
      if (subject.legal_hold) return block(ctx, id, 'legal_hold'); // hold placed after planning

      await withTenant(pool, tenantId, async (c) => {
        await c.query("UPDATE erasure_requests SET status = 'executing' WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
        await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.execution_started', target: { type: 'erasure_request', id }, details: {} });
      });

      const a = lineage.adapter();
      const identity = r.identifiers;
      const erCtx = { requestId: id, pseudonym: pseudonymFor(id, subject.external_ref) };
      const businessBefore = a.businessSnapshot(subject.external_ref);

      const actions = await withTenant(pool, tenantId, async (c) => (await c.query(
        `SELECT ea.*, da.key FROM erasure_actions ea JOIN data_assets da ON da.id = ea.asset_id
         WHERE ea.request_id = $1 ORDER BY da.key`, [id],
      )).rows);

      for (const act of actions) {
        if (act.verification === 'verified') continue; // already done in an earlier run
        let result; let error = null;
        try { result = a.eraseAsset(act.key, identity, erCtx); } catch (err) { error = err.name === 'ConcurrentModificationError' ? 'concurrent_modification' : (err.code ?? 'erasure_failed'); }

        let verification = 'failed'; let outcome = 'failed';
        if (!error) {
          const after = a.discover(identity)[act.key];
          verification = after.error ? 'unverified' : (after.found === 0 ? 'verified' : 'unverified');
          outcome = act.planned_count === 0 && result.processed === 0 && !act.processed_count ? 'none_found' : result.outcome;
        }
        await withTenant(pool, tenantId, async (c) => {
          await c.query(
            `UPDATE erasure_actions SET attempts = attempts + 1, outcome = $2, verification = $3, error = $4,
               processed_count = COALESCE(processed_count, 0) + $5, before_hash = COALESCE(before_hash, $6), after_hash = COALESCE($7, after_hash)
             WHERE id = $1`,
            [act.id, outcome, verification, error, result?.processed ?? 0, result?.before_hash ?? null, result?.after_hash ?? null],
          );
          await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.asset_processed', target: { type: 'erasure_request', id },
            details: { asset: act.key, outcome, verification, processed: result?.processed ?? 0, error } });
        });
      }

      // Post-erasure checks across the whole store.
      const integrity = a.integrity();
      const businessAfter = a.businessSnapshot(subject.external_ref);
      const businessPreserved = canonicalJson(businessBefore) === canonicalJson(businessAfter);
      const final = await withTenant(pool, tenantId, async (c) => (await c.query(
        `SELECT da.key, ea.outcome, ea.verification FROM erasure_actions ea JOIN data_assets da ON da.id = ea.asset_id WHERE ea.request_id = $1`, [id],
      )).rows);
      const clean = final.every((x) => x.verification === 'verified') && integrity.foreign_key_violations === 0 && integrity.integrity === 'ok' && businessPreserved;
      const status = clean ? 'completed' : 'completed_with_exceptions';
      const checks = { integrity, business_records_preserved: businessPreserved };

      await withTenant(pool, tenantId, async (c) => {
        await c.query("UPDATE erasure_requests SET status = $3, plan = plan || jsonb_build_object('post_checks', $4::jsonb) WHERE tenant_id = $1 AND id = $2",
          [tenantId, id, status, JSON.stringify(checks)]);
        await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.executed', target: { type: 'erasure_request', id },
          details: { status, unverified: final.filter((x) => x.verification !== 'verified').map((x) => x.key), ...checks } });
      });
      if (clean) await issueCertificate(ctx, id);
      return detail(tenantId, id);
    } finally {
      if (locked) await lockClient.query("SELECT pg_advisory_unlock(hashtextextended('wimd.erasure:' || $1::text, 0))", [id]).catch(() => {});
      lockClient.release();
    }
  }

  // ── 6. certificate ──
  // Issued automatically when everything verified; for completed_with_exceptions an admin may finalise explicitly,
  // which closes the request and records the exceptions in the certificate.
  async function issueCertificate(ctx, id) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      const r = await load(c, tenantId, id, { lock: true });
      if (!['completed', 'completed_with_exceptions'].includes(r.status)) throw badState(r.status, 'completed or completed_with_exceptions');
      const existing = await certificateRow(c, tenantId, id);
      if (existing) return existing;
      const subject = (await c.query('SELECT * FROM data_subjects WHERE id = $1', [r.subject_id])).rows[0];
      const actions = (await c.query(
        `SELECT da.key, da.name, da.storage_type, da.location, ea.strategy, ea.planned_count, ea.processed_count, ea.outcome, ea.verification,
                ea.before_hash, ea.after_hash, ea.attempts, ea.error, ea.details
         FROM erasure_actions ea JOIN data_assets da ON da.id = ea.asset_id WHERE ea.request_id = $1 ORDER BY da.key`, [id],
      )).rows;
      const issuedAt = now().toISOString();
      const body = {
        type: 'erasure_certificate', version: 1, request_id: id, tenant_id: tenantId,
        subject: { id: subject.id, external_ref_sha256: sha(subject.external_ref) },
        kind: r.kind, status: r.status, identity_verification: { method: r.identity_method, simulated: r.identity_method === 'email_otp_simulated' },
        requested_at: new Date(r.created_at).toISOString(), issued_at: issuedAt,
        storage: actions.map((x) => ({
          asset: x.key, name: x.name, storage_type: x.storage_type, location: x.location, strategy: x.strategy,
          planned: x.planned_count, processed: x.processed_count ?? 0, outcome: x.outcome, verification: x.verification,
          before_sha256: x.before_hash, after_sha256: x.after_hash, attempts: x.attempts, error: x.error, uncertain_not_processed: x.details?.uncertain ?? 0,
        })),
        exceptions: actions.filter((x) => x.verification !== 'verified').map((x) => ({ asset: x.key, verification: x.verification, error: x.error })),
        post_checks: r.plan?.post_checks ?? null,
        third_party_erasure_claimed: false,
        limitations: LIMITATIONS,
      };
      const bodyHash = sha(canonicalJson(body));
      const signature = signer.signDocument(CERTIFICATE_DOMAIN, body);
      const cert = (await c.query(
        `INSERT INTO erasure_certificates (tenant_id, request_id, body, body_hash, key_id, signature, issued_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [tenantId, id, body, bodyHash, signer.keyId, signature, issuedAt],
      )).rows[0];

      // The raw identifiers are no longer needed: keep only digests so this database stops holding them.
      const digests = Object.fromEntries(Object.entries(r.identifiers ?? {}).filter(([, v]) => v).map(([k, v]) => [k, sha(String(v))]));
      await c.query('UPDATE erasure_requests SET identifiers = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, { sha256: digests }]);
      if (r.status === 'completed') await c.query('UPDATE data_subjects SET erased_at = now() WHERE id = $1', [subject.id]);
      await c.query("INSERT INTO notifications (tenant_id, subject_id, kind, body) VALUES ($1,$2,'erasure_completed',$3)",
        [tenantId, subject.id, `Your erasure request ${id.slice(0, 8)} was processed. Status: ${r.status}. A signed certificate is available.`]);
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'erasure.certificate_issued', target: { type: 'erasure_request', id },
        details: { certificate_id: cert.id, body_sha256: bodyHash, key_id: signer.keyId, status: r.status } });
      return cert;
    });
  }

  async function certificateRow(c, tenantId, id) {
    return (await c.query('SELECT * FROM erasure_certificates WHERE tenant_id = $1 AND request_id = $2', [tenantId, id])).rows[0] ?? null;
  }

  const getCertificate = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    await load(c, tenantId, id);
    const cert = await certificateRow(c, tenantId, id);
    if (!cert) throw notFound('No certificate has been issued for this request');
    return cert;
  });

  // Recomputes the body hash and checks the Ed25519 signature against this server's key.
  async function verifyCertificate(tenantId, id) {
    const cert = await getCertificate(tenantId, id);
    const hashOk = sha(canonicalJson(cert.body)) === cert.body_hash;
    const keyOk = cert.key_id === signer.keyId;
    const sigOk = keyOk && signer.verifyDocument(CERTIFICATE_DOMAIN, cert.body, cert.signature);
    return { valid: hashOk && sigOk, body_hash_matches: hashOk, key_id: cert.key_id, key_known: keyOk, signature_valid: sigOk, public_key_pem: signer.publicKeyPem };
  }

  // ── reads ──
  const list = (tenantId, { limit = 50 } = {}) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT r.*, s.external_ref FROM erasure_requests r JOIN data_subjects s ON s.id = r.subject_id
     WHERE r.tenant_id = $1 ORDER BY r.created_at DESC LIMIT $2`, [tenantId, limit],
  )).rows.map((r) => view(r, r)));

  const detail = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    const r = await load(c, tenantId, id);
    const subject = (await c.query('SELECT external_ref, legal_hold, erased_at FROM data_subjects WHERE id = $1', [r.subject_id])).rows[0];
    const actions = (await c.query(
      `SELECT da.key AS asset, ea.strategy, ea.planned_count, ea.processed_count, ea.outcome, ea.verification, ea.attempts, ea.error,
              (ea.details->>'uncertain')::int AS uncertain, ea.before_hash, ea.after_hash, ea.updated_at
       FROM erasure_actions ea JOIN data_assets da ON da.id = ea.asset_id WHERE ea.request_id = $1 ORDER BY da.key`, [id],
    )).rows;
    const cert = await certificateRow(c, tenantId, id);
    return { ...view(r, subject), actions, certificate_id: cert?.id ?? null };
  });

  // Never returns raw identifiers or locators; only which identifier kinds were used.
  function view(r, subject) {
    const { identifiers, plan: p, ...rest } = r;
    const out = { ...rest, external_ref: subject?.external_ref ?? r.external_ref };
    delete out.tenant_id;
    if (p) out.plan = { ...p, actions: p.actions };
    out.identifiers_held = identifiers ? (identifiers.sha256 ? 'digests_only' : 'raw_until_certificate') : 'none';
    return out;
  }

  async function setLegalHold(ctx, subjectRef, { hold, reason }) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      const subject = await getOrCreateSubject(c, tenantId, subjectRef);
      await c.query('UPDATE data_subjects SET legal_hold = $2, legal_hold_reason = $3 WHERE id = $1', [subject.id, hold, hold ? reason : null]);
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: hold ? 'subject.legal_hold_set' : 'subject.legal_hold_released', target: { type: 'data_subject', id: subject.id }, details: {} });
      return { subject_ref: subjectRef, legal_hold: hold, legal_hold_reason: hold ? reason : null };
    });
  }

  return { create, verifyIdentity, plan, execute, issueCertificate, getCertificate, verifyCertificate, list, detail, setLegalHold };
}

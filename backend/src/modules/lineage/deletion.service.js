// Delete a person from the connected seed app (D54). One call does: identity check → discovery → per-storage
// deletion or anonymisation → re-check of every storage → integrity checks → signed receipt.
// All of this is deterministic code; no model is involved.
//
// Safety properties (carried over from the earlier erasure work, D50 history):
// - only strong matches (the person's id, exact email, normalised phone in their own records) are changed;
//   records that match only by name, or a phone on another account, are reported and left alone;
// - the caller must type the person's id to confirm;
// - a per-tenant advisory lock stops two deletions from interleaving;
// - every storage step re-reads the current state, so a failed run can simply be run again;
// - order records stay (without the shipping address and phone) so the shop's business data and references stay valid;
// - only SHA-256 digests of the person's identifiers are stored here.
import { createHash } from 'node:crypto';
import { withTenant } from '../../db/context.js';
import { canonicalJson } from '../audit/chain.js';
import { getOrCreateSubject } from '../subjects/subjects.js';
import { SEED_ASSETS } from '../../adapters/seed/manifest.js';
import { pseudonymFor } from '../../adapters/seed/seedAdapter.js';
import { seedNotRegistered, summarise } from './lineage.service.js';
import { AppError, notFound } from '../../utils/errors.js';

export const RECEIPT_DOMAIN = 'wimd-doc-seed-deletion-receipt-v1';
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const MAX_ATTEMPTS = 3; // the running seed app may append to a log between our read and write

const LIMITATIONS = [
  'Only the storage locations registered for the seed app were processed. Copies outside them (other backups, other systems) are not covered.',
  'No third-party system was contacted, so no third-party deletion is claimed.',
  'The person\'s id is kept as the record key in users, orders, the order export and the backup, so order records stay valid; every personal field there is removed.',
  'Log lines and analytics events are kept under a pseudonymous id so security evidence and aggregate counts survive.',
  'Records that matched only by name, or by a phone number on another account, were not changed.',
];

export function createDeletionService({ pool, audit, signer, lineage, now = () => new Date() }) {
  const names = Object.fromEntries(SEED_ASSETS.map((a) => [a.key, a]));

  async function deleteSubject(ctx, subjectRef, { confirm }) {
    const tenantId = ctx.tenant.id;
    if (confirm !== subjectRef) throw new AppError(422, 'confirmation_mismatch', 'Type the person\'s id exactly to confirm');
    await withTenant(pool, tenantId, async (c) => { if (!(await lineage.integrationFor(c, tenantId))) throw seedNotRegistered(); });
    const a = lineage.adapter();
    const identity = a.resolveIdentity(subjectRef);
    if (!identity) throw notFound('This person is not in the seed app');

    const lock = await pool.connect();
    let locked = false;
    try {
      locked = (await lock.query("SELECT pg_try_advisory_lock(hashtextextended('wimd.seed-deletion:' || $1::text, 0)) AS ok", [tenantId])).rows[0].ok;
      if (!locked) throw new AppError(409, 'deletion_in_progress', 'Another deletion is running; try again in a moment');

      const before = a.discover(identity);
      const { request, subject } = await withTenant(pool, tenantId, async (c) => {
        const s = await getOrCreateSubject(c, tenantId, subjectRef);
        const r = (await c.query(
          "INSERT INTO deletion_requests (tenant_id, subject_id, requested_by, status) VALUES ($1,$2,$3,'running') RETURNING *",
          [tenantId, s.id, ctx.user.id])).rows[0];
        await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'seed_deletion.started',
          target: { type: 'deletion_request', id: r.id }, details: { found: summarise(before).total } });
        return { request: r, subject: s };
      });

      const erCtx = { requestId: request.id, pseudonym: pseudonymFor(request.id, subjectRef) };
      const businessBefore = a.businessSnapshot(subjectRef);
      const results = [];
      for (const key of a.keys) {
        const planned = before[key];
        let result = null; let error = null; let attempts = 0;
        if (planned?.error) error = planned.error;
        else {
          while (attempts < MAX_ATTEMPTS) {
            attempts += 1;
            try { result = a.eraseAsset(key, identity, erCtx); error = null; break; } catch (err) {
              error = err.name === 'ConcurrentModificationError' ? 'concurrent_modification' : (err.code ?? 'deletion_failed');
              if (err.name !== 'ConcurrentModificationError') break;
            }
          }
        }
        const after = error ? null : a.discover(identity)[key];
        const verified = Boolean(after && !after.error && after.found === 0);
        results.push({
          asset: key, name: names[key]?.name ?? key, storage_type: names[key]?.storage_type ?? null, location: names[key]?.location ?? null,
          found_before: planned?.found ?? 0, uncertain_left_alone: planned?.uncertain ?? 0, processed: result?.processed ?? 0,
          outcome: error ? 'failed' : (planned?.found ?? 0) === 0 && !result?.processed ? 'nothing_found' : result.outcome,
          verification: error ? 'failed' : verified ? 'verified' : 'unverified', found_after: after?.found ?? null,
          before_sha256: result?.before_hash ?? null, after_sha256: result?.after_hash ?? null, attempts, error,
        });
      }

      const integrity = a.integrity();
      const businessPreserved = canonicalJson(businessBefore) === canonicalJson(a.businessSnapshot(subjectRef));
      const checks = { integrity, business_records_preserved: businessPreserved };
      const clean = results.every((r) => r.verification === 'verified') && integrity.foreign_key_violations === 0 && integrity.integrity === 'ok' && businessPreserved;
      const status = clean ? 'completed' : 'completed_with_exceptions';
      const completedAt = now().toISOString();

      const receipt = {
        type: 'seed_deletion_receipt', version: 1, request_id: request.id, tenant_id: tenantId,
        subject: { id: subject.id, ref_sha256: sha(subjectRef) },
        identifiers_sha256: Object.fromEntries(Object.entries({ email: identity.email, phone: identity.phone_e164 }).filter(([, v]) => v).map(([k, v]) => [k, sha(v)])),
        requested_at: new Date(request.created_at).toISOString(), completed_at: completedAt, status,
        storage: results, checks, third_party_deletion_claimed: false, limitations: LIMITATIONS,
      };
      const receiptHash = sha(canonicalJson(receipt));
      const signature = signer.signDocument(RECEIPT_DOMAIN, receipt);

      await withTenant(pool, tenantId, async (c) => {
        await c.query(
          `UPDATE deletion_requests SET status = $3, results = $4, checks = $5, receipt = $6, receipt_sha256 = $7, key_id = $8, signature = $9, completed_at = $10
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, request.id, status, JSON.stringify(results), checks, receipt, receiptHash, signer.keyId, signature, completedAt]);
        if (clean) await c.query('UPDATE data_subjects SET erased_at = $2 WHERE id = $1', [subject.id, completedAt]);
        await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'seed_deletion.completed',
          target: { type: 'deletion_request', id: request.id },
          details: { status, receipt_sha256: receiptHash, unverified: results.filter((r) => r.verification !== 'verified').map((r) => r.asset), ...checks } });
      });
      return get(tenantId, request.id);
    } finally {
      if (locked) await lock.query("SELECT pg_advisory_unlock(hashtextextended('wimd.seed-deletion:' || $1::text, 0))", [tenantId]).catch(() => {});
      lock.release();
    }
  }

  const view = (r) => ({
    id: r.id, subject_ref: r.external_ref, status: r.status, results: r.results, checks: r.checks,
    receipt: r.receipt, receipt_sha256: r.receipt_sha256, key_id: r.key_id, signature: r.signature, created_at: r.created_at, completed_at: r.completed_at,
  });

  const list = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT d.id, s.external_ref AS subject_ref, d.status, d.created_at, d.completed_at,
            (SELECT count(*) FROM jsonb_array_elements(d.results) x WHERE x->>'verification' = 'verified')::int AS verified,
            jsonb_array_length(d.results) AS storages
     FROM deletion_requests d JOIN data_subjects s ON s.id = d.subject_id WHERE d.tenant_id = $1 ORDER BY d.created_at DESC LIMIT 100`, [tenantId])).rows);

  const get = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    const r = (await c.query('SELECT d.*, s.external_ref FROM deletion_requests d JOIN data_subjects s ON s.id = d.subject_id WHERE d.tenant_id = $1 AND d.id = $2', [tenantId, id])).rows[0];
    if (!r) throw notFound('Deletion not found');
    return view(r);
  });

  // Recomputes the receipt hash and checks its Ed25519 signature against this server's key.
  async function verify(tenantId, id) {
    const r = await get(tenantId, id);
    if (!r.receipt) throw notFound('This deletion has no receipt yet');
    const hashOk = sha(canonicalJson(r.receipt)) === r.receipt_sha256;
    const keyOk = r.key_id === signer.keyId;
    const sigOk = keyOk && signer.verifyDocument(RECEIPT_DOMAIN, r.receipt, r.signature);
    return { valid: hashOk && sigOk, hash_matches: hashOk, key_known: keyOk, signature_valid: sigOk, public_key_pem: signer.publicKeyPem };
  }

  return { deleteSubject, list, get, verify };
}

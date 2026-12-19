// Tamper-evident audit log.
// - append(): call inside the same transaction as the change being audited, so both commit or neither does.
// - verify(): recomputes every hash and checks every signed checkpoint.
// Details must contain identifiers only (ids, counts, enum values), never names, emails, phones or IPs.
import * as repo from './audit.repository.js';
import { recordHash, normaliseDetails, verifyRows, checkpointPayload } from './chain.js';
import { AppError } from '../../utils/errors.js';

const ACTION_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export function createAuditService({ signer, now = () => new Date() }) {
  async function append(client, { tenantId = null, chainKind = 'tenant', actor, action, target = {}, details = {} }) {
    if (!ACTION_RE.test(action)) throw new Error(`invalid audit action "${action}"`);
    if (!actor?.type) throw new Error('audit actor required');
    const chain = repo.chainFor(tenantId, chainKind);
    const head = await repo.lockHead(client, chain, tenantId);
    const e = {
      chain,
      tenant_id: tenantId,
      seq: head.seq + 1,
      occurred_at: now().toISOString(),
      actor_type: actor.type,
      actor_id: actor.id ?? null,
      action,
      target_type: target.type ?? null,
      target_id: target.id ?? null,
      details: normaliseDetails(details),
      prev_hash: head.head_hash,
    };
    e.hash = recordHash(e);
    await repo.insertEvent(client, e);
    return { seq: e.seq, hash: e.hash };
  }

  async function verify(client, tenantId = null, chainKind = 'tenant') {
    const chain = repo.chainFor(tenantId, chainKind);
    const rows = [];
    for await (const r of repo.iterateEvents(client, chain)) rows.push(r);
    const result = verifyRows(chain, rows);
    const head = await repo.readHead(client, chain);
    const problems = [];
    if (!result.valid) problems.push(result.problem);
    else if (head.seq !== result.checked || head.head_hash !== result.head_hash) {
      problems.push({ seq: head.seq, reason: 'head_mismatch' }); // entries removed from the end, or head altered
    }

    const checkpoints = await repo.listCheckpoints(client, chain);
    let checkpointsValid = 0;
    for (const c of checkpoints) {
      if (c.key_id !== signer.keyId) { problems.push({ seq: c.up_to_seq, reason: 'checkpoint_unknown_key', checkpoint_id: c.id }); continue; }
      if (!signer.verify(checkpointPayload(c), c.signature)) { problems.push({ seq: c.up_to_seq, reason: 'checkpoint_bad_signature', checkpoint_id: c.id }); continue; }
      const recomputed = result.hashesBySeq.get(c.up_to_seq);
      if (recomputed === undefined) {
        // Signed head is beyond what verified: entries were deleted (or the chain broke before this point).
        if (result.valid) problems.push({ seq: c.up_to_seq, reason: 'entries_missing_after_checkpoint', checkpoint_id: c.id });
        continue;
      }
      if (recomputed !== c.head_hash) { problems.push({ seq: c.up_to_seq, reason: 'checkpoint_mismatch', checkpoint_id: c.id }); continue; }
      checkpointsValid += 1;
    }
    return {
      chain,
      valid: problems.length === 0,
      entries_verified: result.checked,
      head: { seq: head.seq, hash: head.head_hash },
      checkpoints: { total: checkpoints.length, valid: checkpointsValid },
      problems,
    };
  }

  async function createCheckpoint(client, tenantId = null, chainKind = 'tenant') {
    const chain = repo.chainFor(tenantId, chainKind);
    const head = await repo.lockHead(client, chain, tenantId);
    if (head.seq === 0) throw new AppError(409, 'empty_chain', 'Nothing to checkpoint yet');
    const existing = await repo.findCheckpoint(client, chain, head.seq);
    if (existing) return { checkpoint: existing, created: false };
    const c = { chain, tenant_id: tenantId, up_to_seq: head.seq, head_hash: head.head_hash, key_id: signer.keyId, signed_at: now().toISOString() };
    c.signature = signer.sign(checkpointPayload(c));
    return { checkpoint: await repo.insertCheckpoint(client, c), created: true };
  }

  return {
    append,
    verify,
    createCheckpoint,
    list: (client, tenantId, opts, chainKind = 'tenant') => repo.listEvents(client, repo.chainFor(tenantId, chainKind), opts),
    listCheckpoints: (client, tenantId, chainKind = 'tenant') => repo.listCheckpoints(client, repo.chainFor(tenantId, chainKind)),
  };
}

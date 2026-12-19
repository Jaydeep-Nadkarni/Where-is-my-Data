// SQL for the audit chain. Every function takes a client that is already inside a transaction with the
// right RLS context (withTenant / withSystem).
import { GENESIS_HASH } from './chain.js';

// Chains: 'system' (identity events), 'tenant:<id>' (tenant governance actions),
// 'consent:<id>' (consent grants and withdrawals, kept separate so they can be verified and exported on their own).
export const CHAIN_KINDS = Object.freeze(['tenant', 'consent']);
export function chainFor(tenantId, kind = 'tenant') {
  if (!tenantId) return 'system';
  if (!CHAIN_KINDS.includes(kind)) throw new Error(`unknown chain kind ${kind}`);
  return `${kind}:${tenantId}`;
}

export async function lockHead(client, chain, tenantId) {
  await client.query(
    'INSERT INTO audit_chain_heads (chain, tenant_id, seq, head_hash) VALUES ($1, $2, 0, $3) ON CONFLICT (chain) DO NOTHING',
    [chain, tenantId, GENESIS_HASH],
  );
  const { rows } = await client.query('SELECT seq, head_hash FROM audit_chain_heads WHERE chain = $1 FOR UPDATE', [chain]);
  return { seq: Number(rows[0].seq), head_hash: rows[0].head_hash };
}

export async function insertEvent(client, e) {
  await client.query(
    `INSERT INTO audit_events (chain, tenant_id, seq, occurred_at, actor_type, actor_id, action, target_type, target_id, details, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [e.chain, e.tenant_id, e.seq, e.occurred_at, e.actor_type, e.actor_id, e.action, e.target_type, e.target_id, e.details, e.prev_hash, e.hash],
  );
  await client.query('UPDATE audit_chain_heads SET seq = $2, head_hash = $3, updated_at = now() WHERE chain = $1', [e.chain, e.seq, e.hash]);
}

export async function readHead(client, chain) {
  const { rows } = await client.query('SELECT seq, head_hash FROM audit_chain_heads WHERE chain = $1', [chain]);
  return rows[0] ? { seq: Number(rows[0].seq), head_hash: rows[0].head_hash } : { seq: 0, head_hash: GENESIS_HASH };
}

export async function* iterateEvents(client, chain, batch = 1000) {
  let after = 0;
  for (;;) {
    const { rows } = await client.query(
      `SELECT chain, seq, occurred_at, actor_type, actor_id, action, target_type, target_id, details, prev_hash, hash
       FROM audit_events WHERE chain = $1 AND seq > $2 ORDER BY seq LIMIT $3`, [chain, after, batch],
    );
    if (!rows.length) return;
    yield* rows;
    after = Number(rows.at(-1).seq);
  }
}

export async function listEvents(client, chain, { afterSeq = 0, limit = 50, targetId = null }) {
  const { rows } = await client.query(
    `SELECT id, seq, occurred_at, actor_type, actor_id, action, target_type, target_id, details, hash
     FROM audit_events WHERE chain = $1 AND seq > $2 AND ($4::text IS NULL OR target_id = $4) ORDER BY seq LIMIT $3`, [chain, afterSeq, limit, targetId],
  );
  return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
}

export async function listCheckpoints(client, chain) {
  const { rows } = await client.query(
    'SELECT id, chain, up_to_seq, head_hash, key_id, signature, signed_at FROM audit_checkpoints WHERE chain = $1 ORDER BY up_to_seq', [chain],
  );
  return rows.map((r) => ({ ...r, up_to_seq: Number(r.up_to_seq) }));
}

export async function findCheckpoint(client, chain, upToSeq) {
  const { rows } = await client.query(
    'SELECT id, chain, up_to_seq, head_hash, key_id, signature, signed_at FROM audit_checkpoints WHERE chain = $1 AND up_to_seq = $2', [chain, upToSeq],
  );
  return rows[0] ? { ...rows[0], up_to_seq: Number(rows[0].up_to_seq) } : null;
}

export async function insertCheckpoint(client, c) {
  const { rows } = await client.query(
    `INSERT INTO audit_checkpoints (chain, tenant_id, up_to_seq, head_hash, key_id, signature, signed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, chain, up_to_seq, head_hash, key_id, signature, signed_at`,
    [c.chain, c.tenant_id, c.up_to_seq, c.head_hash, c.key_id, c.signature, c.signed_at],
  );
  return { ...rows[0], up_to_seq: Number(rows[0].up_to_seq) };
}

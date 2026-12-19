// Pure hash-chain and signature logic (no database access), so it can be unit-tested and reused by
// other append-only logs such as consent events in Phase 3.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);
const HASH_DOMAIN = 'wimd-audit-v1\n';
const CHECKPOINT_DOMAIN = 'wimd-audit-checkpoint-v1\n';

// Deterministic JSON: object keys sorted recursively, no whitespace. Only plain JSON values are allowed.
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('non-finite number in canonical JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new TypeError(`unsupported value in canonical JSON: ${typeof value}`);
}

// Normalises details to exactly what PostgreSQL jsonb will hand back, so hashes survive a round trip.
export const normaliseDetails = (details = {}) => JSON.parse(JSON.stringify(details));

export function recordHash(r) {
  const material = {
    chain: r.chain,
    seq: String(r.seq),
    occurred_at: new Date(r.occurred_at).toISOString(),
    actor_type: r.actor_type,
    actor_id: r.actor_id ?? null,
    action: r.action,
    target_type: r.target_type ?? null,
    target_id: r.target_id ?? null,
    details: r.details ?? {},
    prev_hash: r.prev_hash,
  };
  return createHash('sha256').update(HASH_DOMAIN + canonicalJson(material)).digest('hex');
}

// Walks rows (ordered by seq) and reports the first inconsistency.
export function verifyRows(chain, rows) {
  let prev = GENESIS_HASH;
  let expectedSeq = 1;
  const hashesBySeq = new Map();
  for (const row of rows) {
    const seq = Number(row.seq);
    if (seq !== expectedSeq) return { valid: false, checked: expectedSeq - 1, hashesBySeq, problem: { seq: expectedSeq, reason: 'missing_or_reordered_entry' } };
    if (row.chain !== chain) return { valid: false, checked: seq - 1, hashesBySeq, problem: { seq, reason: 'wrong_chain' } };
    if (row.prev_hash !== prev) return { valid: false, checked: seq - 1, hashesBySeq, problem: { seq, reason: 'broken_link' } };
    const h = recordHash(row);
    if (h !== row.hash) return { valid: false, checked: seq - 1, hashesBySeq, problem: { seq, reason: 'content_modified' } };
    hashesBySeq.set(seq, h);
    prev = h;
    expectedSeq += 1;
  }
  return { valid: true, checked: expectedSeq - 1, head_hash: prev, hashesBySeq };
}

// ───── Ed25519 checkpoint signing ─────
// Document domains live in their own namespace, so they can never equal the checkpoint domain.
const docDomain = (d) => { if (!/^wimd-doc-[a-z][a-z-]{1,40}-v\d+$/.test(d)) throw new Error('invalid document signing domain'); return d; };
export function loadSigner(privateKeyPem) {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('audit signing key must be Ed25519');
  const publicKey = createPublicKey(privateKey);
  const keyId = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
  return {
    keyId,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    sign: (payload) => sign(null, Buffer.from(CHECKPOINT_DOMAIN + canonicalJson(payload)), privateKey).toString('base64'),
    verify: (payload, signature) => verify(null, Buffer.from(CHECKPOINT_DOMAIN + canonicalJson(payload)), publicKey, Buffer.from(signature, 'base64')),
    // Other signed documents (e.g. erasure certificates) use their own domain prefix, so a signature made for
    // one kind of document can never be presented as another.
    signDocument: (domain, payload) => sign(null, Buffer.from(`${docDomain(domain)}\n${canonicalJson(payload)}`), privateKey).toString('base64'),
    verifyDocument: (domain, payload, signature) => verify(null, Buffer.from(`${docDomain(domain)}\n${canonicalJson(payload)}`), publicKey, Buffer.from(signature, 'base64')),
  };
}

export const checkpointPayload = (c) => ({
  chain: c.chain,
  up_to_seq: String(c.up_to_seq),
  head_hash: c.head_hash,
  key_id: c.key_id,
  signed_at: new Date(c.signed_at).toISOString(),
});

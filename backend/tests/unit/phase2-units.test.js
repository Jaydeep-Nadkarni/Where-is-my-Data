import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { canonicalJson, recordHash, verifyRows, GENESIS_HASH, loadSigner, checkpointPayload, normaliseDetails } from '../../src/modules/audit/chain.js';
import { hashPassword, verifyPassword, needsRehash } from '../../src/modules/auth/password.js';
import { can, canAssign, atLeast } from '../../src/modules/tenants/rbac.js';
import { parseCookies, safeEqual } from '../../src/utils/tokens.js';

const FAST = { N: 2 ** 12, r: 8, p: 1 };

test('canonical JSON sorts keys recursively and rejects non-JSON values', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null } }), '{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}');
  assert.throws(() => canonicalJson({ a: undefined }));
  assert.throws(() => canonicalJson({ a: NaN }));
  assert.throws(() => canonicalJson(new Date()));
  assert.deepEqual(normaliseDetails({ a: undefined, b: 1 }), { b: 1 });
});

function chain(n) {
  const rows = [];
  let prev = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq += 1) {
    const r = { chain: 'tenant:x', seq, occurred_at: new Date(Date.UTC(2026, 0, seq)).toISOString(), actor_type: 'user', actor_id: 'u', action: 'a.b', target_type: null, target_id: null, details: { seq }, prev_hash: prev };
    r.hash = recordHash(r);
    prev = r.hash;
    rows.push(r);
  }
  return rows;
}

test('hash chain verifies and pinpoints modification, deletion, reordering and relinking', () => {
  assert.equal(verifyRows('tenant:x', chain(5)).valid, true);
  let rows = chain(5); rows[2] = { ...rows[2], details: { seq: 99 } };
  assert.deepEqual(verifyRows('tenant:x', rows).problem, { seq: 3, reason: 'content_modified' });
  rows = chain(5); rows.splice(1, 1);
  assert.equal(verifyRows('tenant:x', rows).problem.reason, 'missing_or_reordered_entry');
  rows = chain(5); [rows[1], rows[2]] = [rows[2], rows[1]];
  assert.equal(verifyRows('tenant:x', rows).problem.reason, 'missing_or_reordered_entry');
  rows = chain(3); rows[1] = { ...rows[1], prev_hash: 'f'.repeat(64) }; rows[1].hash = recordHash(rows[1]);
  assert.equal(verifyRows('tenant:x', rows).problem.reason, 'broken_link');
  assert.equal(verifyRows('tenant:other', chain(1)).problem.reason, 'wrong_chain');
});

test('checkpoint signatures verify and reject any change', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const s = loadSigner(privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const c = { chain: 'system', up_to_seq: 7, head_hash: 'a'.repeat(64), key_id: s.keyId, signed_at: '2026-12-20T00:00:00.000Z' };
  const sig = s.sign(checkpointPayload(c));
  assert.equal(s.verify(checkpointPayload(c), sig), true);
  assert.equal(s.verify(checkpointPayload({ ...c, up_to_seq: 6 }), sig), false);
  assert.equal(s.verify(checkpointPayload({ ...c, head_hash: 'b'.repeat(64) }), sig), false);
  const { privateKey: rsa } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => loadSigner(rsa.export({ type: 'pkcs8', format: 'pem' })), /Ed25519/);
});

test('password hashing: verify, reject, salt, rehash detection', async () => {
  const h1 = await hashPassword('correct horse battery staple', FAST);
  const h2 = await hashPassword('correct horse battery staple', FAST);
  assert.notEqual(h1, h2, 'random salt');
  assert.equal(await verifyPassword('correct horse battery staple', h1), true);
  assert.equal(await verifyPassword('correct horse battery stapl', h1), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(await verifyPassword('x', 'scrypt$1048577$8$1$AA$AA'), false, 'refuses absurd cost parameters');
  assert.equal(needsRehash(h1), true);
  assert.equal(needsRehash(h1, FAST), false);
});

test('role model', () => {
  assert.equal(atLeast('owner', 'viewer'), true);
  assert.equal(atLeast('viewer', 'analyst'), false);
  assert.equal(atLeast('viewer', 'bogus'), false);
  assert.equal(can('analyst', 'audit.read'), true);
  assert.equal(can('viewer', 'audit.read'), false);
  assert.equal(can('admin', 'members.manage'), true);
  assert.throws(() => can('owner', 'nope'));
  assert.equal(canAssign('admin', 'analyst'), true);
  assert.equal(canAssign('admin', 'admin'), false);
  assert.equal(canAssign('admin', 'owner'), false);
  assert.equal(canAssign('owner', 'owner'), true);
  assert.equal(canAssign('analyst', 'viewer'), false);
});

test('cookie parsing and constant-time compare', () => {
  assert.deepEqual(parseCookies('a=1; wimd_session=abc; a=2'), { a: '1', wimd_session: 'abc' });
  assert.deepEqual(parseCookies(''), {});
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', undefined), false);
});

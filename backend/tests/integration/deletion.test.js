// D54: deleting a person from the connected seed app, on scratch copies of the real seed data (never seed_app/ itself).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { bootstrap, newUser } from './setup.js';
import { copySeed, startSeedApp } from './seedHarness.js';

const API = '/api/v1';
let env; let owner; let base;
const seeds = [];
const freshSeed = () => { const s = copySeed(); seeds.push(s); env.app.locals.seedAppDir = s.dir; return s; };
const sql = (s, q, ...p) => { const d = new DatabaseSync(join(s.dir, 'shop.db'), { readOnly: true }); try { return d.prepare(q).all(...p); } finally { d.close(); } };
const del = (ref, confirm = ref) => owner.c.post(`${base}/subjects/${ref}/delete`, { confirm });

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'delowner');
  base = `${API}/tenants/${owner.personalTenant.id}`;
});
after(async () => { await env?.close(); for (const s of seeds) s.remove(); });

describe('deleting user_402 from every storage location', () => {
  let seed; let r; const ordersBefore = [];
  before(async () => {
    seed = freshSeed();
    assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
    ordersBefore.push(...sql(seed, 'SELECT id, user_id, item, amount, status, created_at FROM orders WHERE user_id = ? ORDER BY id', 'user_402').map((x) => ({ ...x })));
    r = await del('user_402');
  });

  test('completes with every storage verified and integrity intact', () => {
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'completed', JSON.stringify(r.body.results));
    assert.equal(r.body.results.length, 10);
    for (const x of r.body.results) assert.equal(x.verification, 'verified', x.asset);
    assert.equal(r.body.results.find((x) => x.asset === 'sqlite.orders').processed, 5);
    assert.equal(r.body.results.find((x) => x.asset === 'json.analytics').outcome, 'nothing_found');
    assert.equal(r.body.checks.integrity.foreign_key_violations, 0);
    assert.equal(r.body.checks.business_records_preserved, true);
  });

  test('the personal data is actually gone from the seed app files and database', () => {
    const u = sql(seed, 'SELECT * FROM users WHERE id = ?', 'user_402')[0];
    for (const f of ['name', 'email', 'phone', 'dob', 'city', 'pincode', 'address']) assert.equal(u[f], null, f);
    assert.equal(sql(seed, "SELECT count(*) AS n FROM marketing_list WHERE email = 'ananya.kulkarni402@example.com'")[0].n, 0);
    const files = ['logs/app.log', 'logs/access.log', 'data/exports/orders_export_2026-11.json', 'data/cache/session_cache.json', 'data/backups/users_backup_2026-10-31.json'];
    const all = files.map((f) => seed.read(f)).join('\n');
    for (const pii of ['Ananya Kulkarni', '9999912402', '99999 12402', 'ananya.kulkarni402@example.com', 'user=user_402', '/api/users/user_402']) assert.ok(!all.includes(pii), `still present: ${pii}`);
  });

  test('orders keep their business fields; other people are untouched', () => {
    assert.deepEqual(sql(seed, 'SELECT id, user_id, item, amount, status, created_at FROM orders WHERE user_id = ? ORDER BY id', 'user_402').map((x) => ({ ...x })), ordersBefore);
    assert.equal(sql(seed, 'SELECT count(*) AS n FROM users')[0].n, 500);
    assert.notEqual(sql(seed, 'SELECT name FROM users WHERE id = ?', 'user_401')[0].name, null);
  });

  test('the receipt holds no personal values and its signature verifies', async () => {
    const text = JSON.stringify(r.body.receipt);
    assert.ok(!text.includes('Ananya') && !text.includes('kulkarni402') && !text.includes('user_402'));
    assert.equal(r.body.receipt.third_party_deletion_claimed, false);
    const v = await owner.c.get(`${base}/deletions/${r.body.id}/verify`);
    assert.equal(v.body.valid, true, JSON.stringify(v.body));
    // A changed receipt no longer verifies.
    await env.ownerPool.query("UPDATE deletion_requests SET receipt = jsonb_set(receipt, '{status}', '\"failed\"') WHERE id = $1", [r.body.id]);
    assert.equal((await owner.c.get(`${base}/deletions/${r.body.id}/verify`)).body.valid, false);
  });

  test('running it again is safe and finds nothing left', async () => {
    const again = await del('user_402');
    assert.equal(again.status, 201);
    assert.equal(again.body.status, 'completed');
    assert.ok(again.body.results.every((x) => x.processed === 0 && x.verification === 'verified'));
    const list = (await owner.c.get(`${base}/deletions`)).body.deletions;
    assert.equal(list.length, 2);
    assert.equal(list[0].subject_ref, 'user_402');
  });

  test('audit chain records it and stays valid', async () => {
    const actions = [];
    for (let afterSeq = 0; afterSeq !== null;) {
      const page = (await owner.c.get(`${base}/audit/events?after_seq=${afterSeq}&limit=200`)).body;
      actions.push(...page.events.map((e) => e.action));
      afterSeq = page.next_after_seq;
    }
    assert.ok(actions.includes('seed_deletion.started') && actions.includes('seed_deletion.completed'));
    assert.equal((await owner.c.get(`${base}/audit/verify`)).body.valid, true);
  });
});

describe('guards', () => {
  test('wrong confirmation, unknown person and missing integration are refused without changes', async () => {
    const seed = freshSeed();
    assert.equal((await del('user_010', 'user_01')).status, 422);
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_010')[0].email, null);
    assert.equal((await del('user_9999')).status, 404);
    const other = await newUser(env.url, 'delother');
    const ob = `${API}/tenants/${other.personalTenant.id}`;
    assert.equal((await other.c.post(`${ob}/subjects/user_010/delete`, { confirm: 'user_010' })).status, 409); // no seed app linked
    assert.equal((await other.c.post(`${base}/subjects/user_010/delete`, { confirm: 'user_010' })).status, 404); // not their space
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_010')[0].email, null);
  });
});

describe('the running seed app', () => {
  test('after deletion, the seed app\'s own API no longer returns the person\'s details', async () => {
    const seed = freshSeed();
    const app = await startSeedApp(seed.dir);
    try {
      const before = await (await fetch(`${app.url}/api/users/user_123`)).json();
      assert.ok(before.email && before.name);
      // The app appends to access.log while we work; the deletion retries a changed file.
      const r = await del('user_123');
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.status, 'completed', JSON.stringify(r.body.results));
      const after = await (await fetch(`${app.url}/api/users/user_123`)).json();
      for (const f of ['name', 'email', 'phone', 'address']) assert.equal(after[f], null, f);
      const orders = await (await fetch(`${app.url}/api/orders/user_123`)).json();
      assert.ok(orders.every((o) => o.ship_phone === null && o.ship_address === null && o.item));
    } finally { await app.stop(); }
  });
});

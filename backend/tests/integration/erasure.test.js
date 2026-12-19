// Discovery, lineage, erasure and retention against scratch copies of the real seed data (never seed_app/ itself).
// Covers the mandatory demonstration for user_402: discovery across storage layers, erasure/anonymisation,
// verification per storage, preserved order business fields, referential integrity, and a signed certificate.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { writeFileSync, appendFileSync } from 'node:fs';
import { bootstrap, newUser } from './setup.js';
import { copySeed } from './seedHarness.js';

const API = '/api/v1';
let env; let owner; let tenant; let base;
const seeds = [];
const freshSeed = () => { const s = copySeed(); seeds.push(s); env.app.locals.seedAppDir = s.dir; return s; };
const sql = (s, q, ...p) => { const d = new DatabaseSync(join(s.dir, 'shop.db'), { readOnly: true }); try { return d.prepare(q).all(...p); } finally { d.close(); } };

// Runs the whole workflow for one subject and returns the final detail.
async function eraseSubject(ref, { method = 'staff_document_check' } = {}) {
  const created = await owner.c.post(`${base}/erasure-requests`, { subject_ref: ref });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  assert.equal((await owner.c.post(`${base}/erasure-requests/${id}/verify-identity`, { method })).status, 200);
  const planned = await owner.c.post(`${base}/erasure-requests/${id}/plan`);
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  const executed = await owner.c.post(`${base}/erasure-requests/${id}/execute`);
  assert.equal(executed.status, 200, JSON.stringify(executed.body));
  return { id, planned: planned.body, executed: executed.body };
}

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'eraseowner');
  tenant = (await owner.c.post(`${API}/tenants`, { name: 'Seed Shop', mode: 'enterprise' })).body;
  base = `${API}/tenants/${tenant.id}`;
});
after(async () => { await env?.close(); for (const s of seeds) s.remove(); });

describe('storage registry and lineage', () => {
  test('discovery needs the integration; registration is idempotent and single-tenant', async () => {
    freshSeed();
    assert.equal((await owner.c.post(`${base}/subjects/user_402/discover`)).status, 409);
    const reg = await owner.c.post(`${base}/integrations/seed-app`);
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    assert.equal(reg.body.assets, 10);
    assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 200);

    const other = await newUser(env.url, 'othertenant');
    const t2 = (await other.c.post(`${API}/tenants`, { name: 'Other', mode: 'enterprise' })).body;
    assert.equal((await other.c.post(`${API}/tenants/${t2.id}/integrations/seed-app`)).status, 409);
    // Other tenant sees none of this tenant's registry.
    assert.deepEqual((await other.c.get(`${API}/tenants/${t2.id}/assets`)).body.assets, []);

    const assets = (await owner.c.get(`${base}/assets`)).body.assets;
    assert.deepEqual(assets.map((a) => a.key).sort(), ['backup.users', 'cache.session', 'export.orders', 'json.analytics', 'log.access', 'log.app',
      'sqlite.marketing_list', 'sqlite.orders', 'sqlite.tickets', 'sqlite.users']);
    const lin = (await owner.c.get(`${base}/lineage`)).body;
    assert.equal(lin.edges.length, 10);
    assert.ok(lin.edges.some((e) => e.from_key === 'sqlite.users' && e.to_key === 'sqlite.orders' && e.relation === 'foreign_key'));
  });

  test('mandatory 6: user_402 is discovered across every storage layer, without personal values in the response', async () => {
    const r = await owner.c.post(`${base}/subjects/user_402/discover`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const found = Object.fromEntries(Object.entries(r.body.assets).map(([k, v]) => [k, v.found]));
    assert.deepEqual(found, {
      'sqlite.users': 1, 'sqlite.orders': 5, 'sqlite.tickets': 2, 'sqlite.marketing_list': 1, 'log.app': 8, 'log.access': 1,
      'json.analytics': 0, 'export.orders': 5, 'cache.session': 1, 'backup.users': 1,
    });
    assert.equal(r.body.total, 25);
    const text = JSON.stringify(r.body);
    for (const pii of ['Ananya', 'Kulkarni', '9999912402', '99999 12402', 'kulkarni402@', 'Hubballi']) assert.ok(!text.includes(pii), `response leaked ${pii}`);
  });

  test('viewers cannot read lineage; analysts cannot erase', async () => {
    const viewer = await newUser(env.url, 'viewer');
    await owner.c.post(`${base}/members`, { email: viewer.email, role: 'viewer' });
    assert.equal((await viewer.c.get(`${base}/lineage`)).status, 403);
    const analyst = await newUser(env.url, 'analyst');
    await owner.c.post(`${base}/members`, { email: analyst.email, role: 'analyst' });
    assert.equal((await analyst.c.get(`${base}/lineage`)).status, 200);
    assert.equal((await analyst.c.post(`${base}/erasure-requests`, { subject_ref: 'user_402' })).status, 403);
  });
});

describe('mandatory 7–11: erasure of user_402 on a scratch copy', () => {
  let seed; let result;
  const ordersBefore = [];

  before(async () => {
    seed = freshSeed();
    ordersBefore.push(...sql(seed, 'SELECT id, user_id, item, amount, status, created_at FROM orders WHERE user_id = ? ORDER BY id', 'user_402').map((r) => ({ ...r })));
    result = await eraseSubject('user_402');
  });

  test('request completes, every storage action is verified, and a certificate is issued', () => {
    assert.equal(result.executed.status, 'completed', JSON.stringify(result.executed.actions));
    assert.equal(result.executed.actions.length, 10);
    for (const a of result.executed.actions) assert.equal(a.verification, 'verified', a.asset);
    assert.ok(result.executed.certificate_id);
    assert.equal(result.executed.identifiers_held, 'digests_only');
  });

  test('7: personal data is gone from SQLite, logs, analytics, export, cache and backup', () => {
    const u = sql(seed, 'SELECT * FROM users WHERE id = ?', 'user_402')[0];
    for (const f of ['name', 'email', 'phone', 'dob', 'city', 'pincode', 'address']) assert.equal(u[f], null, f);
    assert.equal(sql(seed, "SELECT count(*) AS n FROM marketing_list WHERE email = 'ananya.kulkarni402@example.com'")[0].n, 0);
    for (const t of sql(seed, 'SELECT message FROM tickets WHERE user_id = ?', 'user_402')) assert.match(t.message, /^\[redacted/);
    const files = ['logs/app.log', 'logs/access.log', 'data/exports/orders_export_2026-11.json', 'data/cache/session_cache.json', 'data/backups/users_backup_2026-10-31.json'];
    const all = files.map((f) => seed.read(f)).join('\n');
    for (const pii of ['Ananya Kulkarni', '9999912402', '99999 12402', '99999-12402', 'ananya.kulkarni402@example.com', '12, 4th Cross, Hubballi', 'user=user_402', '/api/users/user_402']) {
      assert.ok(!all.includes(pii), `still present: ${pii}`);
    }
    assert.equal(JSON.parse(seed.read('data/cache/session_cache.json')).user_402, undefined);
  });

  test('8: orders keep their non-personal business fields', () => {
    const after = sql(seed, 'SELECT id, user_id, item, amount, status, created_at FROM orders WHERE user_id = ? ORDER BY id', 'user_402').map((r) => ({ ...r }));
    assert.deepEqual(after, ordersBefore);
    assert.equal(after.length, 5);
    for (const o of sql(seed, 'SELECT ship_address, ship_phone FROM orders WHERE user_id = ?', 'user_402')) { assert.equal(o.ship_address, null); assert.equal(o.ship_phone, null); }
    const exp = JSON.parse(seed.read('data/exports/orders_export_2026-11.json')).filter((r) => r.user_id === 'user_402');
    assert.equal(exp.length, 5);
    assert.ok(exp.every((r) => r.item && r.amount && r.ship_phone === null));
  });

  test('9: referential integrity holds and other subjects are untouched', () => {
    assert.equal(sql(seed, 'PRAGMA foreign_key_check').length, 0);
    assert.equal(sql(seed, 'SELECT count(*) AS n FROM users')[0].n, 500);
    assert.equal(sql(seed, 'SELECT count(*) AS n FROM orders')[0].n, 1037);
    assert.equal(sql(seed, 'SELECT count(*) AS n FROM marketing_list')[0].n, 360);
    assert.equal(sql(seed, 'SELECT name FROM users WHERE id = ?', 'user_401')[0].name !== null, true);
    // Log lines are kept (pseudonymised), not deleted.
    assert.equal(seed.read('logs/app.log').split('\n').filter((l) => l.includes('user=erased_')).length, 8);
    assert.match(seed.read('logs/access.log'), /GET \/api\/users\/erased_[0-9a-f]{12} rows=1/);
  });

  test('10–11: the certificate lists what was actually processed and its signature verifies', async () => {
    const cert = await owner.c.get(`${base}/erasure-requests/${result.id}/certificate`);
    assert.equal(cert.status, 200);
    const body = cert.body.body;
    assert.equal(body.status, 'completed');
    assert.equal(body.third_party_erasure_claimed, false);
    assert.equal(body.storage.length, 10);
    assert.equal(body.storage.find((s) => s.asset === 'sqlite.orders').processed, 5);
    assert.equal(body.storage.find((s) => s.asset === 'json.analytics').outcome, 'none_found');
    assert.equal(body.post_checks.integrity.foreign_key_violations, 0);
    assert.ok(body.limitations.length >= 3);
    assert.ok(!JSON.stringify(body).includes('Ananya') && !JSON.stringify(body).includes('user_402'));

    const v = await owner.c.get(`${base}/erasure-requests/${result.id}/certificate/verify`);
    assert.equal(v.body.valid, true, JSON.stringify(v.body));

    // Tampering with the stored certificate is detectable (append-only trigger blocks it for the app role).
    await assert.rejects(env.appPool.query('UPDATE erasure_certificates SET body_hash = $1', ['x']));
  });

  test('audit chain records the workflow and stays valid; subject is marked erased', async () => {
    const actions = [];
    for (let after = 0; after !== null;) {
      const page = (await owner.c.get(`${base}/audit/events?after_seq=${after}&limit=200`)).body;
      actions.push(...page.events.map((e) => e.action));
      after = page.next_after_seq;
    }
    for (const a of ['erasure.requested', 'erasure.identity_verified', 'erasure.planned', 'erasure.execution_started', 'erasure.asset_processed', 'erasure.executed', 'erasure.certificate_issued']) {
      assert.ok(actions.includes(a), a);
    }
    assert.equal((await owner.c.get(`${base}/audit/verify`)).body.valid, true);
    assert.equal((await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_402' })).status, 409);
    const again = await owner.c.post(`${base}/erasure-requests/${result.id}/execute`);
    assert.equal(again.status, 409);
  });
});

describe('workflow rules', () => {
  test('steps must happen in order; identity method is validated', async () => {
    freshSeed();
    const id = (await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_010' })).body.id;
    assert.equal((await owner.c.post(`${base}/erasure-requests/${id}/plan`)).status, 409);
    assert.equal((await owner.c.post(`${base}/erasure-requests/${id}/execute`)).status, 409);
    assert.equal((await owner.c.post(`${base}/erasure-requests/${id}/verify-identity`, { method: 'retention_schedule' })).status, 422);
    assert.equal((await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_010' })).status, 409); // one open request
    assert.equal((await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_9999' })).status, 404);
  });

  test('legal hold blocks planning, and a hold placed after planning blocks execution', async () => {
    const seed = freshSeed();
    assert.equal((await owner.c.put(`${base}/subjects/user_020/legal-hold`, { hold: true })).status, 422); // reason required
    assert.equal((await owner.c.put(`${base}/subjects/user_020/legal-hold`, { hold: true, reason: 'Pending dispute' })).status, 200);
    const id = (await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_020' })).body.id;
    await owner.c.post(`${base}/erasure-requests/${id}/verify-identity`, { method: 'account_session' });
    const p = await owner.c.post(`${base}/erasure-requests/${id}/plan`);
    assert.equal(p.body.status, 'blocked');
    assert.equal(p.body.blocked_reason, 'legal_hold');
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_020')[0].email, null);

    await owner.c.put(`${base}/subjects/user_020/legal-hold`, { hold: false });
    const id2 = (await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_020' })).body.id;
    await owner.c.post(`${base}/erasure-requests/${id2}/verify-identity`, { method: 'account_session' });
    assert.equal((await owner.c.post(`${base}/erasure-requests/${id2}/plan`)).body.status, 'planned');
    await owner.c.put(`${base}/subjects/user_020/legal-hold`, { hold: true, reason: 'Regulator inquiry' });
    const ex = await owner.c.post(`${base}/erasure-requests/${id2}/execute`);
    assert.equal(ex.body.status, 'blocked');
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_020')[0].email, null);
    await owner.c.put(`${base}/subjects/user_020/legal-hold`, { hold: false });
  });

  test('uncertain name-only matches are reported but never changed', async () => {
    const seed = freshSeed();
    // Find a subject whose name is shared with another user and who is on the marketing list by name only.
    const shared = sql(seed, `SELECT u.id, u.name FROM users u WHERE (SELECT count(*) FROM users v WHERE v.name = u.name) > 1
      AND EXISTS (SELECT 1 FROM marketing_list m WHERE m.name = u.name AND m.email <> u.email) LIMIT 1`)[0];
    assert.ok(shared, 'seed has shared-name subjects');
    const before = sql(seed, 'SELECT count(*) AS n FROM marketing_list WHERE name = ?', shared.name)[0].n;
    const { executed, planned } = await eraseSubject(shared.id);
    const ml = planned.plan.actions.find((a) => a.asset === 'sqlite.marketing_list');
    assert.ok(ml.uncertain >= 1);
    const ownRows = ml.planned;
    assert.equal(sql(seed, 'SELECT count(*) AS n FROM marketing_list WHERE name = ?', shared.name)[0].n, before - ownRows);
    assert.ok(['completed', 'completed_with_exceptions'].includes(executed.status));
  });

  test('partial failure is recorded, retry is safe, and the retry completes', async () => {
    const seed = freshSeed();
    const created = (await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_030' })).body;
    await owner.c.post(`${base}/erasure-requests/${created.id}/verify-identity`, { method: 'staff_document_check' });
    await owner.c.post(`${base}/erasure-requests/${created.id}/plan`);
    // Make the cache file unparsable so that one storage action fails.
    const cachePath = join(seed.dir, 'data/cache/session_cache.json');
    const original = seed.read('data/cache/session_cache.json');
    writeFileSync(cachePath, '{ not json');
    let r = await owner.c.post(`${base}/erasure-requests/${created.id}/execute`);
    assert.equal(r.body.status, 'completed_with_exceptions');
    const failed = r.body.actions.filter((a) => a.verification !== 'verified');
    assert.deepEqual(failed.map((a) => a.asset), ['cache.session']);
    assert.equal(failed[0].outcome, 'failed');
    assert.equal(r.body.certificate_id, null);
    const usersAttempts = r.body.actions.find((a) => a.asset === 'sqlite.users').attempts;

    writeFileSync(cachePath, original);
    r = await owner.c.post(`${base}/erasure-requests/${created.id}/execute`);
    assert.equal(r.body.status, 'completed');
    assert.ok(r.body.certificate_id);
    // Verified actions were not re-run.
    assert.equal(r.body.actions.find((a) => a.asset === 'sqlite.users').attempts, usersAttempts);
    assert.equal(r.body.actions.find((a) => a.asset === 'cache.session').attempts, 2);
    assert.equal(JSON.parse(seed.read('data/cache/session_cache.json')).user_030, undefined);
  });

  test('concurrent execute calls: one runs, the other is refused, and nothing is applied twice', async () => {
    freshSeed();
    const id = (await owner.c.post(`${base}/erasure-requests`, { subject_ref: 'user_040' })).body.id;
    await owner.c.post(`${base}/erasure-requests/${id}/verify-identity`, { method: 'staff_document_check' });
    await owner.c.post(`${base}/erasure-requests/${id}/plan`);
    const [a, b] = await Promise.all([owner.c.post(`${base}/erasure-requests/${id}/execute`), owner.c.post(`${base}/erasure-requests/${id}/execute`)]);
    const statuses = [a.status, b.status].sort();
    assert.ok(statuses[0] === 200, JSON.stringify([a.body, b.body]));
    assert.ok(statuses[1] === 409 || statuses[1] === 200);
    const d = (await owner.c.get(`${base}/erasure-requests/${id}`)).body;
    assert.equal(d.status, 'completed');
    for (const act of d.actions) assert.ok(act.attempts <= 1, `${act.asset} ran ${act.attempts} times`);
  });

  test('a file changed by the app during erasure is not overwritten, and a retry then succeeds', async () => {
    const seed = freshSeed();
    const { createSeedAdapter, pseudonymFor } = await import('../../src/adapters/seed/seedAdapter.js');
    const logPath = join(seed.dir, 'logs/app.log');
    const line = '2026-12-01 10:00:00 INFO marketing_sms_sent user=user_999 phone=+91 99999 10999';
    // The hook runs after the rewritten copy is prepared and before it would replace the file: the seed app "writes".
    const racing = createSeedAdapter({ rootDir: seed.dir, beforeReplace: () => appendFileSync(logPath, `\n${line}`) });
    const id = racing.resolveIdentity('user_050');
    const ctx = { requestId: 'r', pseudonym: pseudonymFor('r', 'user_050') };
    assert.throws(() => racing.eraseAsset('log.app', id, ctx), { name: 'ConcurrentModificationError' });
    assert.ok(seed.read('logs/app.log').endsWith(line), 'appended line survived');
    assert.ok(seed.read('logs/app.log').includes('user=user_050'), 'nothing was replaced');
    const calm = createSeedAdapter({ rootDir: seed.dir });
    assert.ok(calm.eraseAsset('log.app', id, ctx).processed > 0);
    assert.ok(!seed.read('logs/app.log').includes('user=user_050 '));
    assert.ok(seed.read('logs/app.log').endsWith(line));
  });
});

describe('retention', () => {
  test('advance notice first, erasure on a later run, legal hold blocks', async () => {
    const seed = freshSeed();
    const due = '2027-03-01T00:00:00Z';
    const s1 = await owner.c.post(`${base}/retention/schedules`, { subject_ref: 'user_060', reason: 'Account inactive 3 years', due_at: due, notice_days: 30 });
    assert.equal(s1.status, 201, JSON.stringify(s1.body));
    assert.equal((await owner.c.post(`${base}/retention/schedules`, { subject_ref: 'user_060', reason: 'dup', due_at: due, notice_days: 30 })).status, 409);
    await owner.c.post(`${base}/retention/schedules`, { subject_ref: 'user_061', reason: 'Account inactive', due_at: due, notice_days: 30 });
    await owner.c.put(`${base}/subjects/user_061/legal-hold`, { hold: true, reason: 'Litigation' });

    let run = await owner.c.post(`${base}/retention/run`, { as_of: '2027-01-15T00:00:00Z' });
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.simulated, true);
    const byRef = (r) => Object.fromEntries(r.body.results.map((x) => [x.subject_ref, x.action]));
    assert.deepEqual(byRef(run), { user_060: 'not_due', user_061: 'blocked_legal_hold' });

    run = await owner.c.post(`${base}/retention/run`, { as_of: '2027-02-10T00:00:00Z' });
    assert.deepEqual(byRef(run), { user_060: 'advance_notice_recorded' });
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_060')[0].email, null);

    // Due date passed: erasure runs through the normal workflow.
    run = await owner.c.post(`${base}/retention/run`, { as_of: '2027-03-02T00:00:00Z' });
    const r60 = run.body.results.find((x) => x.subject_ref === 'user_060');
    assert.equal(r60.action, 'erased');
    assert.equal(r60.erasure_status, 'completed');
    assert.equal(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_060')[0].email, null);
    assert.notEqual(sql(seed, 'SELECT email FROM users WHERE id = ?', 'user_061')[0].email, null);

    const detail = (await owner.c.get(`${base}/erasure-requests/${r60.erasure_request_id}`)).body;
    assert.equal(detail.kind, 'retention');
    assert.equal(detail.identity_method, 'retention_schedule');
    const schedules = (await owner.c.get(`${base}/retention/schedules`)).body.schedules;
    assert.deepEqual(Object.fromEntries(schedules.map((x) => [x.external_ref, x.status])), { user_060: 'erasure_requested', user_061: 'blocked' });
    const notes = (await env.appPool.query("SELECT kind, channel, body FROM notifications WHERE kind = 'retention_advance_notice'")).rows;
    assert.equal(notes.length, 0, 'RLS hides notifications without tenant context');
  });
});

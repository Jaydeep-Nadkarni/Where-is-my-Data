// D56: trace one seed customer's data (stored places, copies between them, who accessed it, incidents, messages).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, newUser } from './setup.js';
import { copySeed } from './seedHarness.js';

let env; let owner; let base; let seed;
before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'traceowner');
  base = `/api/v1/tenants/${owner.personalTenant.id}`;
  seed = copySeed();
  env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
  const t = owner.personalTenant.id;
  await env.ownerPool.query(`INSERT INTO ingested_events (event_id, tenant_id, source, type, occurred_at, actor_type, actor_id, actor_verified, payload) VALUES
    (gen_random_uuid(), $1, 'seed_app', 'seed.user_read', now(), 'staff', 'staff_3', false, '{"rows":1,"subject_ref":"user_402","columns":["email","phone"]}'),
    (gen_random_uuid(), $1, 'seed_app', 'seed.user_read', now(), 'staff', 'staff_3', false, '{"rows":1,"subject_ref":"user_402"}'),
    (gen_random_uuid(), $1, 'seed_app', 'seed.admin_export', now(), 'staff', 'staff_9', false, '{"rows":2,"table":"users","record_ids":["user_401","user_402"]}'),
    (gen_random_uuid(), $1, 'seed_app', 'seed.user_read', now(), 'staff', 'staff_3', false, '{"rows":1,"subject_ref":"user_010"}')`, [t]);
});
after(async () => { await env?.close(); seed?.remove(); });

test('people list is searchable and paged', async () => {
  const all = await owner.c.get(`${base}/seed-people?limit=5`);
  assert.equal(all.status, 200);
  assert.equal(all.body.total, 500);
  assert.equal(all.body.rows.length, 5);
  const one = await owner.c.get(`${base}/seed-people?q=user_402`);
  assert.deepEqual(one.body.rows.map((r) => r.id), ['user_402']);
  assert.equal(one.body.rows[0].orders, 5);
});

test('trace shows places, verified copies and who accessed the person', async () => {
  const r = await owner.c.get(`${base}/subjects/user_402/trace`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const has = r.body.stored.filter((s) => s.found > 0).map((s) => s.key);
  assert.ok(has.length >= 9, has.join(','));
  assert.ok(has.includes('sqlite.users') && has.includes('backup.users'));
  assert.ok(r.body.flows.some((f) => f.from === 'sqlite.orders' && f.to === 'export.orders'));
  assert.ok(r.body.flows.every((f) => has.includes(f.from) && has.includes(f.to)));
  const reads = r.body.accesses.find((x) => x.type === 'seed.user_read');
  assert.deepEqual([reads.actor_id, reads.times, reads.actor_verified], ['staff_3', 2, false]);
  assert.ok(r.body.accesses.some((x) => x.type === 'seed.admin_export' && x.actor_id === 'staff_9' && x.in_bulk));
  assert.ok(!r.body.accesses.some((x) => x.times > 2)); // user_010's read is not counted
});

test('unknown people and other accounts are refused', async () => {
  assert.equal((await owner.c.get(`${base}/subjects/user_999/trace`)).status, 404);
  const other = await newUser(env.url, 'traceother');
  assert.equal((await other.c.get(`/api/v1/tenants/${other.personalTenant.id}/subjects/user_402/trace`)).status, 409);
  assert.equal((await other.c.get(`${base}/subjects/user_402/trace`)).status, 404);
});

// Breach detection over real seed telemetry (the Python seed app with the hook, on a scratch copy) and synthetic events.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { bootstrap, newUser } from './setup.js';
import { copySeed, startSeedApp } from './seedHarness.js';

const API = '/api/v1';
let env; let owner; let tenant; let base; let token; let seed; let app;
const sql = (q, ...p) => { const d = new DatabaseSync(join(seed.dir, 'shop.db'), { readOnly: true }); try { return d.prepare(q).all(...p); } finally { d.close(); } };
const detect = () => env.app.locals.services.incidents.processOutbox();
const ingest = (events) => fetch(`${env.url}${API}/internal/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ events }),
}).then((r) => r.status);
const ev = (type, payload, actor = 'staff_7', at = new Date()) => ({
  event_id: randomUUID(), source: 'seed_hook', type, occurred_at: at.toISOString(), actor: { type: 'staff', id: actor, verified: false }, evidence_level: 1, payload,
});
async function eventsCount() {
  return (await owner.c.get(`${base}/events?limit=200`)).body.events.length;
}
async function waitForEvents(n) {
  for (let i = 0; i < 100; i += 1) { if (await eventsCount() >= n) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('events did not arrive');
}
const incidentsBy = async (rule) => (await owner.c.get(`${base}/incidents?limit=200`)).body.incidents.filter((i) => i.rule === rule);

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'incowner');
  tenant = owner.personalTenant;
  base = `${API}/tenants/${tenant.id}`;
  token = (await owner.c.post(`${base}/service-tokens`, { name: 'seed hook', source: 'seed_hook' })).body.token;
  seed = copySeed();
  env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
  app = await startSeedApp(seed.dir, { WIMD_ENABLED: '1', WIMD_BACKEND_URL: env.url, WIMD_SERVICE_TOKEN: token });
});
after(async () => { await app?.stop(); seed?.remove(); await env?.close(); });

describe('mandatory 12–15 on the real seed app', () => {
  test('12: a bulk export of users is detected with evidence and exact affected subjects', async () => {
    assert.equal((await fetch(`${app.url}/api/admin/export?table=users`)).status, 200);
    await waitForEvents(1);
    const run = await detect();
    assert.equal(run.incidents_created, 1);
    const [inc] = await incidentsBy('bulk_export');
    assert.equal(inc.status, 'DETECTED');
    assert.equal(inc.severity, 'high');
    assert.equal(inc.actor_id, 'staff_9');
    assert.equal(inc.actor_verified, false);
    assert.equal(inc.record_count, 500);
    assert.equal(inc.affected_subjects, 500);
    assert.deepEqual(inc.fields, ['address', 'city', 'dob', 'email', 'name', 'phone', 'pincode']);

    const d = (await owner.c.get(`${base}/incidents/${inc.id}`)).body;
    assert.equal(d.evidence.length, 1);
    assert.equal(d.evidence[0].summary.rows, 500);
    assert.equal(d.history[0].to_status, 'DETECTED');
    assert.match(d.detection_reason, /500 rows of users/);
    // Evidence and incident carry no personal values.
    assert.ok(!JSON.stringify(d).includes('Ananya') && !JSON.stringify(d).includes('@example.com'));
  });

  test('13: an orders export maps order ids to their owners exactly', async () => {
    await fetch(`${app.url}/api/admin/export?table=orders`);
    await waitForEvents(2);
    await detect();
    const inc = (await incidentsBy('bulk_export')).find((i) => i.resource === 'seed:orders');
    const expected = sql('SELECT DISTINCT user_id FROM orders ORDER BY user_id').map((r) => r.user_id);
    const got = (await owner.c.get(`${base}/incidents/${inc.id}/affected?limit=1000`)).body.subjects;
    assert.deepEqual(got.map((s) => s.subject_ref), expected);
    assert.ok(got.every((s) => s.basis === 'owner of exported order'));
    assert.deepEqual(inc.fields, ['ship_address', 'ship_phone']);
    assert.equal(inc.affected_status, 'complete');
  });

  test('14: repeated exports join the open incident instead of creating new ones', async () => {
    await fetch(`${app.url}/api/admin/export?table=users`);
    await waitForEvents(3);
    const run = await detect();
    assert.equal(run.incidents_created, 0);
    const users = (await incidentsBy('bulk_export')).filter((i) => i.resource === 'seed:users');
    assert.equal(users.length, 1);
    assert.equal(users[0].event_count, 2);
    assert.equal(users[0].affected_subjects, 500); // same people, not double counted
  });

  test('15: many profile reads by one actor raise a read-burst incident; a few reads do not', async () => {
    for (let n = 1; n <= 5; n += 1) await fetch(`${app.url}/api/users/user_${String(n).padStart(3, '0')}`);
    await waitForEvents(8);
    await detect();
    assert.equal((await incidentsBy('profile_read_burst')).length, 0);
    for (let n = 6; n <= 25; n += 1) await fetch(`${app.url}/api/users/user_${String(n).padStart(3, '0')}`);
    await waitForEvents(28);
    await detect();
    const [burst] = await incidentsBy('profile_read_burst');
    assert.ok(burst);
    assert.equal(burst.actor_id, 'staff_1');
    assert.equal(burst.affected_subjects, 25);
  });
});

describe('false positives and edge cases', () => {
  test('small exports, unknown tables and reads of missing users raise nothing', async () => {
    const before = (await owner.c.get(`${base}/incidents?limit=200`)).body.incidents.length;
    assert.equal(await ingest([
      ev('seed.admin_export', { table: 'tickets', rows: 10, columns: ['id', 'message'], record_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }),
      ev('seed.admin_export', { table: 'secrets', rows: 900, columns: [], record_ids: [] }),
      ...Array.from({ length: 30 }, (_, i) => ev('seed.user_read', { subject_ref: `nobody_${i}`, rows: 0, columns: [] }, 'staff_2')),
    ]), 202);
    await detect();
    assert.equal((await owner.c.get(`${base}/incidents?limit=200`)).body.incidents.length, before);
  });

  test('reads spread beyond the window are not a burst', async () => {
    const t0 = Date.now() - 6 * 3600_000;
    await ingest(Array.from({ length: 25 }, (_, i) => ev('seed.user_read', { subject_ref: `user_${100 + i}`, rows: 1, columns: ['id'] }, 'staff_3', new Date(t0 + i * 11 * 60_000))));
    await detect();
    assert.equal((await incidentsBy('profile_read_burst')).filter((i) => i.actor_id === 'staff_3').length, 0);
  });

  test('ticket export with ids not in the seed is marked partial', async () => {
    await ingest([ev('seed.admin_export', { table: 'tickets', rows: 60, columns: ['id', 'user_id', 'message'], record_ids: [...Array.from({ length: 59 }, (_, i) => i + 1), 999999] }, 'staff_5')]);
    await detect();
    const inc = (await incidentsBy('bulk_export')).find((i) => i.actor_id === 'staff_5');
    assert.equal(inc.affected_status, 'partial');
    assert.deepEqual(inc.fields, ['message']);
  });

  test('events are processed once; other tenants see nothing', async () => {
    assert.equal((await detect()).processed, 0);
    const other = await newUser(env.url, 'incother');
    const t2 = other.personalTenant;
    assert.deepEqual((await other.c.get(`${API}/tenants/${t2.id}/incidents`)).body.incidents, []);
    const any = (await incidentsBy('bulk_export'))[0];
    assert.equal((await other.c.get(`${API}/tenants/${t2.id}/incidents/${any.id}`)).status, 404);
  });
});

describe('lifecycle and drafts', () => {
  test('human-only lifecycle with notes and audit', async () => {
    const inc = (await incidentsBy('bulk_export')).find((i) => i.resource === 'seed:users');
    const analyst = owner; // single-user product (D51): the owner makes every decision
    const move = (who, to, note) => who.c.post(`${base}/incidents/${inc.id}/transition`, note ? { to, note } : { to });

    assert.equal((await move(analyst, 'TRIAGE')).status, 200);
    assert.equal((await move(owner, 'CONFIRMED', 'skip')).status, 409);  // must investigate first
    assert.equal((await move(analyst, 'INVESTIGATING')).status, 200);

    let drafts = (await owner.c.get(`${base}/incidents/${inc.id}/drafts`)).body;
    assert.equal(drafts.state, 'suspected');
    assert.equal(drafts.sent, false);
    assert.match(drafts.affected_person_notice, /No notice should be sent/);
    assert.equal(drafts.regulator_report.affected_subjects, 500);

    assert.equal((await move(owner, 'CONFIRMED')).status, 422);           // note required
    assert.equal((await move(owner, 'CONFIRMED', 'Export not approved by data owner')).status, 200);
    drafts = (await owner.c.get(`${base}/incidents/${inc.id}/drafts`)).body;
    assert.equal(drafts.state, 'confirmed');
    assert.match(drafts.affected_person_notice, /email/);
    assert.equal(drafts.regulator_report.draft, true);

    assert.equal((await move(owner, 'CONTAINMENT', 'Export endpoint access revoked')).status, 200);
    assert.equal((await move(owner, 'RESOLVED', 'Closed')).status, 200);
    assert.equal((await move(owner, 'TRIAGE')).status, 409);
    const d = (await owner.c.get(`${base}/incidents/${inc.id}`)).body;
    assert.deepEqual(d.history.map((h) => h.to_status), ['DETECTED', 'TRIAGE', 'INVESTIGATING', 'CONFIRMED', 'CONTAINMENT', 'RESOLVED']);
    assert.equal((await owner.c.get(`${base}/incidents/${inc.id}/drafts`)).body.state, 'confirmed');
    assert.equal((await owner.c.get(`${base}/audit/verify`)).body.valid, true);

    // After resolution a new export opens a new incident.
    await fetch(`${app.url}/api/admin/export?table=users`);
    await new Promise((r) => setTimeout(r, 500));
    await detect();
    assert.equal((await incidentsBy('bulk_export')).filter((i) => i.resource === 'seed:users').length, 2);
  });

  test('false positive path needs an admin note and drafts say so', async () => {
    const inc = (await incidentsBy('bulk_export')).find((i) => i.actor_id === 'staff_5');
    assert.equal((await owner.c.post(`${base}/incidents/${inc.id}/transition`, { to: 'FALSE_POSITIVE', note: 'Scheduled support review' })).status, 200);
    assert.equal((await owner.c.get(`${base}/incidents/${inc.id}/drafts`)).body.state, 'false_positive');
    await assert.rejects(env.appPool.query('DELETE FROM incident_history'));
  });
});

describe('overview', () => {
  test('counts come from the database', async () => {
    const o = (await owner.c.get(`${base}/overview`)).body;
    assert.equal(o.integration.registered, 1);
    assert.equal(o.assets.total, 10);
    const total = Object.values(o.incidents.by_status).reduce((a, b) => a + b, 0);
    assert.equal(total, (await owner.c.get(`${base}/incidents?limit=200`)).body.incidents.length);
    assert.ok(o.events.last_24h > 0);
  });
});

describe('seed data view', () => {
  test('owner can page through every storage location read-only; others cannot', async () => {
    const before = (await import('node:fs')).readFileSync(`${seed.dir}/shop.db`);
    for (const a of (await owner.c.get(`${base}/assets`)).body.assets) {
      const r = await owner.c.get(`${base}/seed-data/${a.key}?limit=5`);
      assert.equal(r.status, 200, a.key);
      assert.ok(r.body.total > 0 && r.body.rows.length <= 5, a.key);
    }
    const users = (await owner.c.get(`${base}/seed-data/sqlite.users?offset=400&limit=500`)).body;
    assert.equal(users.total, 500);
    assert.equal(users.rows.length, 100);
    assert.equal((await owner.c.get(`${base}/seed-data/sqlite.nope`)).status, 404);
    assert.equal((await owner.c.get(`${base}/seed-data/..%2Fetc?limit=1`)).status, 422);
    const other = await newUser(env.url, 'seedpeek');
    assert.equal((await other.c.get(`${base}/seed-data/sqlite.users`)).status, 404);
    assert.equal((await other.c.get(`${API}/tenants/${other.personalTenant.id}/seed-data/sqlite.users`)).status, 409, 'not connected');
    assert.ok(before.equals((await import('node:fs')).readFileSync(`${seed.dir}/shop.db`)), 'shop.db unchanged');
  });
});

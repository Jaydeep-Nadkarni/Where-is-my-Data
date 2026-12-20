// D61: tracking reach, fingerprinting ingest, leak simulator, sensitive-data finder, "download my data".
// Seed features run on a scratch copy of the seed data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { bootstrap, newUser, client } from './setup.js';
import { copySeed } from './seedHarness.js';

const API = '/api/v1';
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
let env; let owner; let base; let seed; let token;
const now = new Date().toISOString(); const today = now.slice(0, 10);
const dev = (method, path, body) => fetch(env.url + API + path, { method, headers: { origin: EXT_ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'b2owner');
  base = `${API}/tenants/${owner.personalTenant.id}`;
  seed = copySeed(); env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
  const code = (await owner.c.post(`${base}/devices/enrolment-codes`, { kind: 'extension' })).body.code;
  token = (await fetch(env.url + API + '/devices/enrol', { method: 'POST', headers: { origin: EXT_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Chrome', kind: 'extension' }) }).then((r) => r.json())).device_token;
  const conn = (page, host) => ({ day: today, page_host: page, request_host: host, request_type: 'script', count: 2, first_seen: now, last_seen: now });
  assert.equal((await dev('POST', '/device/connections', { connections: [conn('news.example', 'www.google-analytics.com'), conn('shop.example', 'www.google-analytics.com'), conn('shop.example', 'connect.facebook.net'), conn('blog.example', 'blog.example')] })).status, 202);
});
after(async () => { await env?.close(); seed?.remove(); });

test('tracking reach counts distinct sites per company', async () => {
  const r = await owner.c.get(`${base}/tracking-reach?days=7`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total_sites, 3);
  const g = r.body.companies.find((c) => c.company === 'Google');
  assert.deepEqual([g.site_count, g.sites, g.share], [2, ['news.example', 'shop.example'], 67]);
  assert.equal(r.body.companies[0].company, 'Google');
});

test('fingerprinting rows are validated, stored and shown per site', async () => {
  const row = { day: today, page_host: 'www.shop.example', technique: 'canvas', script_host: 'cdn.fpvendor.example', count: 1, first_seen: now, last_seen: now };
  assert.equal((await dev('POST', '/device/fingerprints', { fingerprints: [row, { ...row }, { ...row, technique: 'webgl', script_host: null }] })).status, 202);
  assert.equal((await dev('POST', '/device/fingerprints', { fingerprints: [{ ...row, technique: 'battery' }] })).status, 422);
  assert.equal((await dev('POST', '/device/fingerprints', { fingerprints: [{ ...row, values: 'x' }] })).status, 422);
  const site = await owner.c.get(`${base}/websites/shop.example?days=7`);
  const canvas = site.body.fingerprinting.find((f) => f.technique === 'canvas');
  assert.deepEqual([canvas.script_site, canvas.times], ['fpvendor.example', 2]);
  assert.ok(site.body.fingerprinting.some((f) => f.technique === 'webgl' && f.script_site === ''));
  const list = await owner.c.get(`${base}/websites?days=7`);
  assert.deepEqual(list.body.sites.find((s) => s.page_site === 'shop.example').fingerprinting, ['canvas', 'webgl']);
});

test('leak simulator counts people and fields from real storage, read-only', async () => {
  const before = sql('SELECT count(*) AS n FROM users')[0].n;
  const r = await owner.c.get(`${base}/exposure?keys=backup.users`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.simulated, true);
  assert.equal(r.body.people_exposed, 500);
  assert.ok(r.body.fields.some((f) => f.field === 'email' && f.records === 500));
  assert.ok(r.body.related.some((e) => e.from === 'sqlite.users' && e.to === 'backup.users'));
  const two = await owner.c.get(`${base}/exposure?keys=cache.session,export.orders`);
  assert.equal(two.body.places.length, 2);
  assert.ok(two.body.people_exposed >= Math.max(...two.body.places.map((p) => p.people)));
  assert.equal((await owner.c.get(`${base}/exposure?keys=nope.table`)).status, 404);
  assert.equal((await owner.c.get(`${base}/exposure?keys=a;drop`)).status, 422);
  assert.equal(sql('SELECT count(*) AS n FROM users')[0].n, before);
});

test('sensitive finder reports masked samples only', async () => {
  const r = await owner.c.get(`${base}/sensitive-scan`);
  assert.equal(r.status, 200);
  const phones = r.body.findings.find((f) => f.key === 'sqlite.tickets' && f.kind === 'phone');
  assert.ok(phones.count > 0);
  const raw = JSON.stringify(r.body);
  const somePhone = sql("SELECT phone FROM users LIMIT 1")[0].phone.replace(/\D/g, '').slice(-10);
  assert.ok(!raw.includes(somePhone), 'unmasked phone in response');
  assert.ok(!/@example\.com/.test(raw) || r.body.findings.every((f) => f.examples.every((e) => !e.sample.includes('@') || e.sample.includes('•'))));
  assert.ok(r.body.findings.some((f) => f.key === 'json.analytics' && /not a hash/.test(f.note ?? '')));
});

test('a customer downloads their own data; the download is audited', async () => {
  const email = sql("SELECT email FROM users WHERE id = 'user_402'")[0].email;
  const c = client(env.url);
  const s = await c.post(`${API}/portal/auth/start`, { email });
  await c.post(`${API}/portal/auth/verify`, { email, code: s.body.code });
  const r = await c.get(`${API}/portal/export`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customer_id, 'user_402');
  assert.equal(r.body.format, 'wimd-subject-export-v1');
  assert.equal(r.body.profile.id, 'user_402');
  assert.ok(r.body.storage_places.some((p) => p.key === 'backup.users' && p.records_found === 1));
  assert.ok(!('csrf_token' in r.body));
  const a = await env.ownerPool.query("SELECT count(*)::int AS n FROM audit_events WHERE action = 'subject.data_exported'");
  assert.equal(a.rows[0].n, 1);
  assert.equal((await client(env.url).get(`${API}/portal/export`)).status, 401);
});

function sql(q) { const d = new DatabaseSync(join(seed.dir, 'shop.db'), { readOnly: true }); try { return d.prepare(q).all(); } finally { d.close(); } }

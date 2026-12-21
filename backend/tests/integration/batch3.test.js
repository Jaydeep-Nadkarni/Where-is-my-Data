// D62: per-app privacy score, country and idle, cookies, consent timing, safety history, retention scanner,
// minimisation report, staff baseline, notifications and signed evidence reports. Seed parts use a scratch copy.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, newUser } from './setup.js';
import { copySeed } from './seedHarness.js';
import { analyseBaseline } from '../../src/modules/lineage/governance.service.js';

const API = '/api/v1';
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
let env; let owner; let other; let base; let seed; let ext; let desk;
const now = new Date().toISOString(); const today = now.slice(0, 10);
const call = (token, path, body) => fetch(env.url + API + path, { method: 'POST', headers: { origin: EXT_ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
async function enrol(kind) {
  const code = (await owner.c.post(`${base}/devices/enrolment-codes`, { kind })).body.code;
  return (await fetch(env.url + API + '/devices/enrol', { method: 'POST', headers: { origin: EXT_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code, name: kind, kind }) }).then((r) => r.json())).device_token;
}

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'b3owner'); other = await newUser(env.url, 'b3other');
  base = `${API}/tenants/${owner.personalTenant.id}`;
  seed = copySeed(); env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
  ext = await enrol('extension'); desk = await enrol('desktop');
});
after(async () => { await env?.close(); seed?.remove(); });

test('desktop rows get a country, idle counts and a per-app privacy score', async () => {
  const net = (x = {}) => ({ day: today, process: 'chrome.exe', remote_ip: '142.250.183.14', remote_port: 443, protocol: 'tcp', remote_host: 'stats.g.doubleclick.net', scope: 'public', connections: 2, first_seen: now, last_seen: now, ...x });
  const r = await call(desk, '/device/network', { connections: [net({ idle_connections: 1 }), net({ process: 'game.exe', remote_ip: '8.8.8.8', remote_host: null, remote_port: 80 }), net({ process: 'game.exe', remote_ip: '192.168.1.1', remote_host: null, scope: 'private' })] });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal((await call(desk, '/device/network', { connections: [net({ idle_connections: -1 })] })).status, 422);
  const s = (await owner.c.get(`${base}/network?days=7`)).body;
  const chrome = s.processes.find((p) => p.process === 'chrome.exe');
  assert.equal(chrome.idle_connections, 1);
  assert.ok(chrome.privacy.score < 100 && chrome.privacy.deductions.some((d) => /Google/.test(d.reason)), JSON.stringify(chrome.privacy));
  assert.ok(s.processes.find((p) => p.process === 'game.exe').privacy.deductions.some((d) => /80/.test(d.reason)));
  assert.equal(s.countries.find((c) => c.country === 'US')?.programs, 2, JSON.stringify(s.countries));
  assert.ok(s.idle.some((i) => i.process === 'chrome.exe' && i.tracker_entity === 'Google'));
});

test('cookies are stored without values and consent timing is summed per site', async () => {
  const ck = { day: today, page_host: 'www.shop.example', cookie_domain: '.doubleclick.net', name: 'IDE', days: 390, secure: true, http_only: true, same_site: 'no_restriction' };
  assert.equal((await call(ext, '/device/cookies', { cookies: [ck, { ...ck, name: '_x', cookie_domain: 'cdn.other.example', days: null, same_site: 'lax' }] })).status, 202);
  assert.equal((await call(ext, '/device/cookies', { cookies: [{ ...ck, value: 'secret' }] })).status, 422);
  assert.equal((await call(desk, '/device/cookies', { cookies: [ck] })).status, 409);
  const cs = { day: today, page_host: 'shop.example', banner: true, interacted: true, trackers_before: ['www.google-analytics.com', 'connect.facebook.net'], visits: 1, visits_with_trackers_before: 1, first_seen: now, last_seen: now };
  assert.equal((await call(ext, '/device/consent', { consent: [cs] })).status, 202);
  assert.equal((await call(ext, '/device/consent', { consent: [{ ...cs, trackers_before: ['google-analytics.com'] }] })).status, 202);
  assert.equal((await call(ext, '/device/consent', { consent: [{ ...cs, visits_with_trackers_before: 5 }] })).body.rejected, 1);
  await call(ext, '/device/connections', { connections: [{ day: today, page_host: 'shop.example', request_host: 'www.google-analytics.com', request_type: 'script', count: 1, first_seen: now, last_seen: now }] });
  const site = (await owner.c.get(`${base}/websites/shop.example?days=7`)).body;
  assert.deepEqual(site.cookies.map((c) => [c.cookie_site, c.name, c.tracker_entity]), [['doubleclick.net', 'IDE', 'Google'], ['other.example', '_x', null]]);
  assert.deepEqual([site.consent.visits, site.consent.visits_with_trackers_before_banner, site.consent.trackers_before], [2, 2, ['facebook.net', 'google-analytics.com']]);
  assert.equal(site.history.length, 1);
  assert.equal(site.history[0].day, today);
  const list = (await owner.c.get(`${base}/websites?days=7`)).body.sites.find((x) => x.page_site === 'shop.example');
  assert.deepEqual([list.cookies, list.tracker_cookies, list.trackers_before_consent.length], [2, 1, 2]);
});

test('retention scan and minimisation report read the seed without changing it', async () => {
  const r = await owner.c.get(`${base}/retention?days=365`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customers, 500);
  assert.ok(r.body.due > 0 && r.body.people.every((p) => p.inactive_days > 365));
  assert.equal((await owner.c.get(`${base}/retention?days=5`)).status, 422);
  const m = (await owner.c.get(`${base}/minimisation`)).body;
  const phone = m.families.find((f) => f.family === 'phone');
  assert.ok(phone.copies >= 4 && phone.extra_copies >= 2, JSON.stringify(phone));
  assert.ok(m.families.find((f) => f.family === 'marketing segment').read_times === 0);
  assert.equal((await other.c.get(`${base}/minimisation`)).status, 404);
});

test('staff baseline flags only a large jump above the usual', () => {
  const day = (n) => new Date(Date.now() - n * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
  const rows = [1, 2, 3, 4, 5].map((n) => ({ actor_id: 'staff_7', verified: false, day: day(n), records: 10 + n, events: 3 }));
  const quiet = analyseBaseline([...rows, { actor_id: 'staff_7', verified: false, day: day(0), records: 20, events: 2 }], new Date());
  assert.equal(quiet.actors[0].spike, false);
  const spike = analyseBaseline([...rows, { actor_id: 'staff_7', verified: false, day: day(0), records: 400, events: 5 }], new Date());
  assert.deepEqual([spike.actors[0].spike, spike.actors[0].today], [true, 400]);
});

test('alerts worker raises deduplicated notifications, respects settings, and they can be read', async () => {
  assert.equal((await owner.c.put(`${base}/settings`, { alerts_off: ['retention_due'], retention_days: 365 })).status, 200);
  assert.equal((await owner.c.put(`${base}/settings`, { alerts_off: ['nope'] })).status, 422);
  const first = (await owner.c.post(`${base}/notifications/scan`)).body.added;
  assert.ok(first >= 2, `added ${first}`);
  assert.equal((await owner.c.post(`${base}/notifications/scan`)).body.added, 0);
  const n = (await owner.c.get(`${base}/notifications`)).body;
  assert.equal(n.unread, first);
  assert.ok(n.items.some((i) => i.kind === 'desktop_tracker' && /chrome\.exe/.test(i.title)));
  assert.ok(n.items.some((i) => i.kind === 'consent_tracking'));
  assert.ok(!n.items.some((i) => i.kind === 'retention_due'));
  await owner.c.post(`${base}/notifications/read`, { ids: [n.items[0].id] });
  assert.equal((await owner.c.get(`${base}/notifications`)).body.unread, first - 1);
  await owner.c.post(`${base}/notifications/read`, {});
  assert.equal((await owner.c.get(`${base}/notifications`)).body.unread, 0);
  assert.equal((await other.c.get(`${base}/notifications`)).status, 404);
  const all = await env.app.locals.services.notifications.scanAll();
  assert.ok(all.tenants >= 1);
});

test('signed evidence report: stored, verifiable, PDF, and tamper is detected', async () => {
  assert.equal((await owner.c.post(`${base}/reports`, { kind: 'customer', ref: 'bad ref' })).status, 422);
  const r = await owner.c.post(`${base}/reports`, { kind: 'customer', ref: 'user_402' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const v = (await owner.c.get(`${base}/reports/${r.body.id}/verify`)).body;
  assert.deepEqual([v.valid, v.hash_ok, v.signature_ok], [true, true, true]);
  const pdf = await fetch(env.url + `${base}/reports/${r.body.id}/pdf`, { headers: { cookie: owner.c.cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(bytes.length > 1000);
  await env.ownerPool.query("UPDATE evidence_reports SET content = jsonb_set(content, '{title}', '\"edited\"') WHERE id = $1", [r.body.id]);
  const bad = (await owner.c.get(`${base}/reports/${r.body.id}/verify`)).body;
  assert.deepEqual([bad.valid, bad.hash_ok], [false, false]);
  assert.equal((await owner.c.get(`${base}/reports`)).body.reports.length, 1);
  assert.equal((await other.c.get(`${base}/reports/${r.body.id}/verify`)).status, 404);
});

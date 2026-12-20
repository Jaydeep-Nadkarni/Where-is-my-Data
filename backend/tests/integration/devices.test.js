// Phase 6: device enrolment and revocation, website telemetry ingest and summaries, tenant isolation,
// data minimisation, and the HIBP breach check (with HIBP replaced by a local fake: no real network calls).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bootstrap, newUser } from './setup.js';

const API = '/api/v1';
let env; let alice; let base; const hibpCalls = [];
const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

// Fake upstream for HIBP and Pwned Passwords. Records every URL and header so tests can prove what was sent.
async function fakeFetch(url, opts) {
  hibpCalls.push({ url: String(url), headers: opts.headers });
  const u = new URL(url);
  if (u.host === 'haveibeenpwned.com') {
    if (u.pathname.includes(encodeURIComponent('clean'))) return new Response('', { status: 404 });
    return Response.json([{ Name: 'ExampleShop', Title: 'Example Shop', Domain: 'example.test', BreachDate: '2024-01-02', AddedDate: '2024-02-01T00:00:00Z', PwnCount: 1000, DataClasses: ['Email addresses', 'Passwords'], IsVerified: true, IsSensitive: false }]);
  }
  if (u.host === 'api.pwnedpasswords.com') return new Response('0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2\r\n', { status: 200 });
  return new Response('', { status: 500 });
}

const deviceCall = (method, path, token, body, headers = {}) => fetch(env.url + API + path, {
  method, headers: { origin: EXT_ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function enrol(user, b, kind = 'extension') {
  const code = (await user.c.post(`${b}/devices/enrolment-codes`, { kind })).body.code;
  return deviceCall('POST', '/devices/enrol', null, { code, name: 'Chrome on laptop', kind });
}
const today = new Date().toISOString().slice(0, 10);
const conn = (page, host, extra = {}) => ({ day: today, page_host: page, request_host: host, request_type: 'script', count: 3, first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), ...extra });

before(async () => {
  env = await bootstrap({ configOver: { hibpApiKey: 'test-key-not-real' }, hibpFetch: fakeFetch });
  alice = await newUser(env.url, 'alice');
  base = `${API}/tenants/${alice.personalTenant.id}`;
});
after(async () => { await env?.close(); });

describe('enrolment', () => {
  test('a one-time code becomes a device token; the code cannot be reused', async () => {
    const code = (await alice.c.post(`${base}/devices/enrolment-codes`, { kind: 'extension' })).body.code;
    const first = await deviceCall('POST', '/devices/enrol', null, { code, name: 'Chrome', kind: 'extension' });
    assert.equal(first.status, 201);
    assert.match(first.body.device_token, /^wimd_dt_/);
    const again = await deviceCall('POST', '/devices/enrol', null, { code, name: 'Chrome 2', kind: 'extension' });
    assert.equal(again.status, 401);
    assert.equal((await deviceCall('GET', '/device/me', first.body.device_token)).status, 200);
  });

  test('wrong kind, unknown and malformed codes are refused', async () => {
    const code = (await alice.c.post(`${base}/devices/enrolment-codes`, { kind: 'desktop' })).body.code;
    assert.equal((await deviceCall('POST', '/devices/enrol', null, { code, name: 'x', kind: 'extension' })).status, 401);
    assert.equal((await deviceCall('POST', '/devices/enrol', null, { code: 'wimd_ec_nottherealcode00', name: 'x', kind: 'extension' })).status, 401);
    assert.equal((await deviceCall('POST', '/devices/enrol', null, { code: 'abc', name: 'x', kind: 'extension' })).status, 422);
  });

  test('codes and tokens are stored only as digests', async () => {
    const r = await enrol(alice, base);
    const { rows } = await env.ownerPool.query('SELECT token_hash FROM devices');
    assert.ok(rows.every((x) => !x.token_hash.includes('wimd_dt_')));
    assert.ok(rows.some((x) => x.token_hash === createHash('sha256').update(r.body.device_token).digest('hex')));
  });

  test('revocation blocks the device immediately and is audited', async () => {
    const r = await enrol(alice, base);
    const first = await deviceCall('POST', '/device/connections', r.body.device_token, { connections: [conn('news.example.com', 'cdn.example.com')] });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal((await alice.c.del(`${base}/devices/${r.body.device.id}`)).status, 204);
    assert.equal((await deviceCall('POST', '/device/connections', r.body.device_token, { connections: [conn('news.example.com', 'cdn.example.com')] })).status, 401);
    assert.equal((await alice.c.del(`${base}/devices/${r.body.device.id}`)).status, 404);
    const audit = (await alice.c.get(`${base}/audit/events?limit=200`)).body;
    const actions = (audit.events ?? audit.entries ?? []).map((e) => e.action);
    assert.ok(actions.includes('device.revoked') && actions.includes('device.enrolled'));
  });
});

describe('website telemetry', () => {
  let token; let tenantBase;
  before(async () => {
    const bob = await newUser(env.url, 'bob');
    tenantBase = `${API}/tenants/${bob.personalTenant.id}`;
    token = (await enrol(bob, tenantBase)).body.device_token;
    env.bob = bob;
  });

  test('server classifies first/third party and trackers itself, and aggregates counts', async () => {
    const r = await deviceCall('POST', '/device/connections', token, { connections: [
      conn('www.news.example.co.uk', 'static.news.example.co.uk'),
      conn('www.news.example.co.uk', 'www.google-analytics.com'),
      conn('www.news.example.co.uk', 'www.google-analytics.com'),
      conn('www.news.example.co.uk', 'cdn.unknownvendor.test'),
      conn('www.news.example.co.uk', 'bad host!'),
    ] });
    assert.equal(r.status, 202);
    assert.deepEqual([r.body.accepted, r.body.rejected], [4, 1]);
    const s = (await env.bob.c.get(`${tenantBase}/websites`)).body;
    assert.equal(s.evidence_level, 1);
    assert.equal(s.sites[0].page_site, 'example.co.uk');
    assert.equal(s.sites[0].tracker_domains, 1);
    assert.equal(s.sites[0].third_party_domains, 2);
    const d = (await env.bob.c.get(`${tenantBase}/websites/example.co.uk`)).body.destinations;
    const ga = d.find((x) => x.request_site === 'google-analytics.com');
    assert.equal(ga.requests, 6);
    assert.equal(ga.tracker_category, 'analytics');
    assert.equal(d.find((x) => x.request_site === 'unknownvendor.test').tracker_category, null); // unclassified, not "safe"
    assert.equal(d.find((x) => x.request_site === 'example.co.uk').third_party, false);
  });

  test('payloads with paths, query strings or extra fields are rejected (data minimisation)', async () => {
    assert.equal((await deviceCall('POST', '/device/connections', token, { connections: [{ ...conn('a.test', 'b.test'), url: 'https://b.test/?email=x' }] })).status, 422);
    assert.equal((await deviceCall('POST', '/device/connections', token, { connections: [conn('a.test', 'b.test/path?x=1')] })).status, 202);
    const { rows } = await env.ownerPool.query("SELECT request_host FROM website_connections WHERE request_host LIKE '%/%' OR request_host LIKE '%?%'");
    assert.equal(rows.length, 0);
  });

  test('form check: kinds only, scored per site with every deduction explained', async () => {
    const form = (extra = {}) => ({ day: today, page_host: 'shop.formsite.test', action_host: 'pay.formsite.test', kinds: ['email', 'phone'], secure: true,
      trackers_present: ['static.hotjar.com'], count: 1, first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), ...extra });
    await deviceCall('POST', '/device/connections', token, { connections: [
      conn('shop.formsite.test', 'shop.formsite.test', { request_type: 'main_frame', insecure: true }),
      conn('shop.formsite.test', 'static.hotjar.com'), conn('shop.formsite.test', 'connect.facebook.net'),
    ] });
    let r = await deviceCall('POST', '/device/forms', token, { forms: [form(), form()] });
    assert.equal(r.status, 202);
    assert.equal(r.body.accepted, 2);
    // values or unknown kinds are refused
    assert.equal((await deviceCall('POST', '/device/forms', token, { forms: [{ ...form(), value: 'a@b.test' }] })).status, 422);
    assert.equal((await deviceCall('POST', '/device/forms', token, { forms: [form({ kinds: ['email_address_value'] })] })).status, 422);
    const site = (await env.bob.c.get(`${tenantBase}/websites/formsite.test`)).body;
    assert.equal(site.forms.length, 1);
    assert.deepEqual(site.forms[0].kinds, ['email', 'phone']);
    assert.equal(site.forms[0].submissions, 2);
    assert.deepEqual(site.forms[0].trackers_present, ['hotjar.com']);
    assert.ok(site.safety.score < 50, `score ${site.safety.score}`);
    assert.equal(site.safety.score, 100 - site.safety.deductions.reduce((a, d) => a + d.points, 0));
    assert.ok(site.safety.deductions.some((d) => /HTTPS/.test(d.reason)));
    const sum = (await env.bob.c.get(`${tenantBase}/websites`)).body;
    assert.ok(sum.forms.some((f) => f.kind === 'email'));
    assert.ok(sum.sites.find((x) => x.page_site === 'formsite.test').safety.warn);
    const { rows } = await env.ownerPool.query('SELECT * FROM form_submissions');
    assert.ok(!JSON.stringify(rows).includes('@'), 'no values stored');
  });

  test('device tokens never work as user sessions and vice versa', async () => {
    assert.equal((await deviceCall('GET', `/tenants/${env.bob.personalTenant.id}/websites`, token)).status, 401);
    assert.equal((await env.bob.c.post(`${API}/device/connections`, { connections: [conn('a.test', 'b.test')] })).status, 401);
  });

  test('tenants are isolated: alice cannot read bob\'s websites or devices', async () => {
    assert.equal((await alice.c.get(`${tenantBase}/websites`)).status, 404);
    assert.equal((await alice.c.get(`${tenantBase}/devices`)).status, 404);
    const own = (await alice.c.get(`${base}/websites`)).body;
    assert.ok(!own.sites.some((s) => s.page_site === 'example.co.uk'));
  });
});

describe('breach check', () => {
  test('email check needs explicit consent and checks only the signed-in user\'s own email', async () => {
    assert.equal((await alice.c.post(`${base}/breach-check/email`, {})).status, 422);
    assert.equal((await alice.c.post(`${base}/breach-check/email`, { consent: true, email: 'someone@else.test' })).status, 422);
    hibpCalls.length = 0;
    const r = await alice.c.post(`${base}/breach-check/email`, { consent: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'reported_by_third_party');
    assert.equal(r.body.breaches[0].title, 'Example Shop');
    assert.equal(hibpCalls.length, 1);
    assert.ok(hibpCalls[0].url.includes(encodeURIComponent(alice.email)));
    assert.equal(hibpCalls[0].headers['hibp-api-key'], 'test-key-not-real');
  });

  test('the email is not written to the audit log', async () => {
    const { rows } = await env.ownerPool.query("SELECT details::text AS d FROM audit_events WHERE action = 'breach_check.email'");
    assert.ok(rows.length >= 1);
    assert.ok(rows.every((r) => !r.d.includes(alice.email)));
  });

  test('password range proxy forwards only a 5-character prefix', async () => {
    hibpCalls.length = 0;
    const r = await alice.c.get(`${base}/breach-check/password-range/5BAA6`);
    assert.equal(r.status, 200);
    assert.equal(hibpCalls[0].url, 'https://api.pwnedpasswords.com/range/5BAA6');
    assert.equal(hibpCalls[0].headers['add-padding'], 'true');
    assert.equal((await alice.c.get(`${base}/breach-check/password-range/5BAA61E4`)).status, 422);
    assert.equal((await alice.c.get(`${base}/breach-check/password-range/zzzzz`)).status, 422);
  });
});

describe('desktop agent network telemetry', () => {
  let token; let b; let carol;
  const net = (extra = {}) => ({ day: today, process: 'chrome.exe', remote_ip: '142.250.183.14', remote_port: 443, protocol: 'tcp', remote_host: 'stats.g.doubleclick.net', scope: 'public', connections: 2, first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), ...extra });
  before(async () => {
    carol = await newUser(env.url, 'carol');
    b = `${API}/tenants/${carol.personalTenant.id}`;
    token = (await enrol(carol, b, 'desktop')).body.device_token;
  });

  test('desktop rows are stored per process with server-side classification and summarised', async () => {
    const r = await deviceCall('POST', '/device/network', token, { connections: [net(), net(), net({ process: 'Code.exe', remote_ip: '150.171.110.87', remote_host: null })] });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const s = (await carol.c.get(`${b}/network`)).body;
    assert.equal(s.totals.processes, 2);
    const dc = s.destinations.find((d) => d.destination === 'doubleclick.net');
    assert.deepEqual([dc.connections, dc.tracker_category, dc.new_24h], [4, 'advertising', true]);
    assert.equal(s.destinations.find((d) => d.process === 'Code.exe').unresolved, true);
  });

  test('bad process names, IPs and wrong device kinds are refused', async () => {
    assert.equal((await deviceCall('POST', '/device/network', token, { connections: [net({ process: 'C:\\evil\\x.exe' })] })).status, 422);
    assert.equal((await deviceCall('POST', '/device/network', token, { connections: [net({ remote_ip: 'not-an-ip' })] })).status, 422);
    assert.equal((await deviceCall('POST', '/device/network', token, { connections: [net({ scope: 'loopback' })] })).status, 422);
    const ext = (await enrol(carol, b, 'extension')).body.device_token;
    assert.equal((await deviceCall('POST', '/device/network', ext, { connections: [net()] })).status, 409);
    assert.equal((await deviceCall('POST', '/device/connections', token, { connections: [conn('a.test', 'b.test')] })).status, 409);
  });

  test('other tenants cannot read this network view', async () => {
    assert.equal((await alice.c.get(`${b}/network`)).status, 404);
  });
});

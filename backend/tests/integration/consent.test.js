// Consent governance, including the mandatory competition test run against the real seed app (Python) with the hook.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, newUser } from './setup.js';
import { copySeed, startSeedApp } from './seedHarness.js';

const API = '/api/v1';
let env;
let owner;
let tenant;
let token;

const internal = (method, path, body, tok = token) => fetch(`${env.url}${API}${path}`, {
  method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const check = (subject, fields, purpose = 'marketing', tok = token) => internal('POST', '/internal/consent/check', { subject_ref: subject, purpose, fields }, tok);
const setConsent = (subject, fields, notice = 'mkt-v1', purpose = 'marketing') => internal('PUT', `/internal/subjects/${subject}/consents/${purpose}`, { fields, notice_version: notice });

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'consentowner');
  tenant = (await owner.c.post(`${API}/tenants`, { name: 'Seed Shop', mode: 'enterprise' })).body;
  token = (await owner.c.post(`${API}/tenants/${tenant.id}/service-tokens`, { name: 'seed hook', source: 'seed_hook' })).body.token;
  const p = await owner.c.post(`${API}/tenants/${tenant.id}/consent/purposes`, {
    key: 'marketing', name: 'Marketing messages', description: 'Festive offers by SMS', fields: ['phone', 'name'], notice_version: 'mkt-v1',
  });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal((await owner.c.post(`${API}/tenants/${tenant.id}/consent/purposes`, {
    key: 'analytics', name: 'Analytics', description: 'Usage analytics', fields: ['city', 'device'], notice_version: 'an-v1',
  })).status, 201);
});
after(async () => { await env?.close(); });

describe('mandatory demonstration: marketing consent on the real seed app (user_402)', () => {
  test('grant → send succeeds → withdraw → send blocked → audit has both events', async () => {
    const seed = copySeed();
    const app = await startSeedApp(seed.dir, { WIMD_ENABLED: '1', WIMD_BACKEND_URL: env.url, WIMD_SERVICE_TOKEN: token });
    const send = () => fetch(`${app.url}/api/marketing/send/user_402`, { method: 'POST' }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const marketingLines = () => seed.read('logs/app.log').split('\n').filter((l) => l.includes('marketing_sms_sent user=user_402')).length;
    try {
      // 0. No consent recorded yet: blocked.
      let r = await send();
      assert.equal(r.status, 403);
      assert.equal(r.body.error, 'consent_required');

      // 1. Grant marketing consent (data subject, via the app).
      r = await setConsent('user_402', { phone: true, name: true });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body.changes.map((c) => c.action), ['consent.granted']);

      // 2. Permitted operation succeeds.
      r = await send();
      assert.equal(r.status, 200);
      assert.equal(r.body.sent_to, '9999912402');
      assert.equal(marketingLines(), 1);

      // 3. Withdraw (same call, same effort).
      r = await setConsent('user_402', { phone: false, name: false });
      assert.deepEqual(r.body.changes.map((c) => c.action), ['consent.withdrawn']);

      // 4./5. The same operation is now blocked, and nothing new is sent or logged.
      r = await send();
      assert.equal(r.status, 403);
      assert.equal(r.body.reason, 'consent_not_granted');
      assert.equal(marketingLines(), 1, 'no SMS logged after withdrawal');

      // 6. Audit history: both events, in order, on a valid chain.
      const hist = await owner.c.get(`${API}/tenants/${tenant.id}/subjects/user_402/consent-history`);
      const actions = hist.body.events.map((e) => [e.action, e.details.fields.join(','), e.details.notice_version]);
      assert.deepEqual(actions, [['consent.granted', 'name,phone', 'mkt-v1'], ['consent.withdrawn', 'name,phone', 'mkt-v1']]);
      assert.ok(hist.body.events.every((e) => e.actor_type === 'service' && e.details.context.on_behalf_of === 'data_subject'));
      const v = await owner.c.get(`${API}/tenants/${tenant.id}/consent/verify`);
      assert.equal(v.body.valid, true, JSON.stringify(v.body.problems));

      const decisions = (await owner.c.get(`${API}/tenants/${tenant.id}/consent/decisions`)).body.decisions
        .filter((d) => d.subject_ref === 'user_402' || d.subject_ref === null).map((d) => d.allowed).reverse();
      assert.deepEqual(decisions, [false, true, false], 'every enforcement decision is recorded');

      // Telemetry from the hook reaches the backend (sent asynchronously).
      await fetch(`${app.url}/api/admin/export?table=users`);
      let types = [];
      for (let i = 0; i < 30 && !types.includes('seed.admin_export'); i += 1) {
        await new Promise((res) => setTimeout(res, 100));
        types = (await owner.c.get(`${API}/tenants/${tenant.id}/events?limit=50`)).body.events.map((e) => e.type);
      }
      assert.ok(types.includes('seed.marketing_sent') && types.includes('seed.marketing_blocked') && types.includes('seed.admin_export'), types.join());
      const exp = (await owner.c.get(`${API}/tenants/${tenant.id}/events?type=seed.admin_export`)).body.events[0];
      assert.equal(exp.payload.rows, 500);
      assert.equal(exp.payload.record_ids.length, 500);
      assert.ok(exp.payload.columns.includes('phone'));
      assert.doesNotMatch(JSON.stringify(exp.payload), /9999912402|ananya/i, 'events carry ids and column names, not personal data');
    } finally { await app.stop(); seed.remove(); }
  });

  test('hook fails closed when the backend is unreachable, and is a no-op when disabled', async () => {
    await setConsent('user_402', { phone: true, name: true });
    const seed = copySeed();
    const down = await startSeedApp(seed.dir, { WIMD_ENABLED: '1', WIMD_BACKEND_URL: 'http://127.0.0.1:9', WIMD_SERVICE_TOKEN: token, WIMD_TIMEOUT_SECONDS: '1' });
    try {
      const r = await fetch(`${down.url}/api/marketing/send/user_402`, { method: 'POST' });
      assert.equal(r.status, 403);
      assert.equal((await r.json()).reason, 'consent_service_unreachable');
    } finally { await down.stop(); }
    const badToken = await startSeedApp(seed.dir, { WIMD_ENABLED: '1', WIMD_BACKEND_URL: env.url, WIMD_SERVICE_TOKEN: 'wimd_st_wrong' });
    try {
      assert.equal((await fetch(`${badToken.url}/api/marketing/send/user_402`, { method: 'POST' })).status, 403);
    } finally { await badToken.stop(); }
    const off = await startSeedApp(seed.dir, { WIMD_ENABLED: '0' });
    try {
      const r = await fetch(`${off.url}/api/marketing/send/user_402`, { method: 'POST' });
      assert.equal(r.status, 200, 'original behaviour preserved when the hook is disabled');
      assert.equal((await fetch(`${off.url}/api/users/user_402`)).status, 200);
    } finally { await off.stop(); seed.remove(); }
    await setConsent('user_402', { phone: false, name: false });
  });
});

describe('consent rules', () => {
  test('field-specific: every required field must be granted', async () => {
    await setConsent('user_101', { phone: true });
    let r = await check('user_101', ['phone', 'name']);
    assert.equal(r.body.allowed, false);
    assert.deepEqual(r.body.missing_fields, ['name']);
    r = await check('user_101', ['phone']);
    assert.equal(r.body.allowed, true);
  });

  test('purpose-specific: consent for one purpose never covers another', async () => {
    await setConsent('user_102', { city: true, device: true }, 'an-v1', 'analytics');
    assert.equal((await check('user_102', ['city'], 'analytics')).body.allowed, true);
    assert.equal((await check('user_102', ['phone'], 'marketing')).body.allowed, false);
    const state = await owner.c.get(`${API}/tenants/${tenant.id}/subjects/user_102/consents`);
    assert.equal(state.body.consents.marketing.phone.granted, false);
    assert.equal(state.body.consents.analytics.city.granted, true);
  });

  test('unknown purpose, unknown field, unknown subject and stale notice are rejected or denied', async () => {
    assert.equal((await check('user_103', ['phone'], 'profiling')).body.reason, 'unknown_purpose');
    assert.equal((await check('user_103', ['email'])).body.reason, 'field_not_in_purpose');
    assert.equal((await check('never_seen', ['phone'])).body.reason, 'no_consent_recorded');
    assert.equal((await setConsent('user_103', { email: true })).status, 422);
    assert.equal((await setConsent('user_103', { phone: true }, 'mkt-v0')).status, 409, 'grants need the current notice');
    assert.equal((await setConsent('user_103', { phone: false }, undefined)).status, 200, 'withdrawal never needs a notice version');
    assert.equal((await internal('PUT', '/internal/subjects/user_103/consents/marketing', { fields: {} })).status, 422);
  });

  test('no-op changes write no events; staff endpoint needs admin', async () => {
    await setConsent('user_104', { phone: true });
    const again = await setConsent('user_104', { phone: true });
    assert.deepEqual(again.body.changes, []);
    const viewer = await newUser(env.url, 'consentviewer');
    await owner.c.post(`${API}/tenants/${tenant.id}/members`, { email: viewer.email, role: 'viewer' });
    const r = await fetch(`${env.url}${API}/tenants/${tenant.id}/subjects/user_104/consents/marketing`, {
      method: 'PUT', headers: { 'content-type': 'application/json', cookie: viewer.c.cookie, 'x-csrf-token': viewer.c.csrf }, body: JSON.stringify({ fields: { phone: false } }),
    });
    assert.equal(r.status, 403);
    const staff = await fetch(`${env.url}${API}/tenants/${tenant.id}/subjects/user_104/consents/marketing`, {
      method: 'PUT', headers: { 'content-type': 'application/json', cookie: owner.c.cookie, 'x-csrf-token': owner.c.csrf }, body: JSON.stringify({ fields: { phone: false }, context: { channel: 'phone' } }),
    });
    assert.equal(staff.status, 200);
    assert.equal((await check('user_104', ['phone'])).body.allowed, false);
  });

  test('concurrent grant/withdraw requests leave state equal to the last recorded event', async () => {
    const ops = Array.from({ length: 30 }, (_, i) => setConsent('user_105', { phone: i % 2 === 0 }));
    const results = await Promise.all(ops);
    assert.ok(results.every((r) => r.status === 200));
    const hist = (await owner.c.get(`${API}/tenants/${tenant.id}/subjects/user_105/consent-history`)).body.events;
    for (let i = 1; i < hist.length; i += 1) assert.notEqual(hist[i].action, hist[i - 1].action, 'events strictly alternate: no lost or duplicate transitions');
    const last = hist.at(-1).action === 'consent.granted';
    const state = (await owner.c.get(`${API}/tenants/${tenant.id}/subjects/user_105/consents`)).body.consents.marketing.phone.granted;
    assert.equal(state, last);
    assert.equal((await check('user_105', ['phone'])).body.allowed, last);
    assert.equal((await owner.c.get(`${API}/tenants/${tenant.id}/consent/verify`)).body.valid, true);
  });

  test('another tenant cannot read or use this tenant\'s consent', async () => {
    const other = await newUser(env.url, 'consentother');
    const t2 = (await other.c.post(`${API}/tenants`, { name: 'Other Shop', mode: 'enterprise' })).body;
    const tok2 = (await other.c.post(`${API}/tenants/${t2.id}/service-tokens`, { name: 'x', source: 'seed_hook' })).body.token;
    const r = await check('user_101', ['phone'], 'marketing', tok2);
    assert.equal(r.body.allowed, false);
    assert.equal(r.body.reason, 'unknown_purpose');
    assert.equal((await other.c.get(`${API}/tenants/${tenant.id}/subjects/user_101/consents`)).status, 404);
  });
});

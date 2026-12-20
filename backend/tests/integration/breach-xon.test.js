// D64: without HIBP_API_KEY the email breach check uses XposedOrNot's free breach-analytics API (stubbed here).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, newUser } from './setup.js';

const API = '/api/v1';
let env; let u; let base; const calls = []; let mode = 'found';
async function fakeFetch(url, opts) {
  calls.push({ url: String(url), headers: opts?.headers ?? {} });
  const h = new URL(String(url)).host;
  if (h !== 'api.xposedornot.com') return new Response('', { status: 500 });
  if (mode === 'found') return Response.json({ ExposedBreaches: { breaches_details: [{ breach: 'ExampleShop', domain: 'shop.example', xposed_date: '2021', xposed_records: 12000, xposed_data: 'Email addresses;Passwords;Phone numbers', verified: 'Yes', password_risk: 'plaintext', industry: 'Retail', searchable: 'Yes' }] }, BreachesSummary: { site: 'ExampleShop' } });
  if (mode === 'null') return Response.json({ BreachMetrics: null, BreachesSummary: { site: '' }, ExposedBreaches: null, ExposedPastes: null });
  if (mode === '404') return Response.json({ Error: 'Not found' }, { status: 404 });
  if (mode === '429') return Response.json({ retry_after: 60 }, { status: 429 });
  return Response.json({ ExposedBreaches: { breaches_details: 'oops' } });
}

before(async () => {
  env = await bootstrap({ configOver: { hibpApiKey: null }, hibpFetch: fakeFetch });
  u = await newUser(env.url, 'xon');
  base = `${API}/tenants/${u.personalTenant.id}`;
});
after(async () => { await env?.close(); });

test('without an HIBP key the check is on and names XposedOrNot', async () => {
  const r = (await u.c.get(`${base}/breach-check`)).body;
  assert.deepEqual([r.email_check_enabled, r.email_provider, r.email_provider_name], [true, 'xposedornot', 'XposedOrNot']);
});

test('found breaches are mapped and only the own account email is sent (consent schema shared with the HIBP path)', async () => {
  calls.length = 0; mode = 'found';
  const r = await u.c.post(`${base}/breach-check/email`, { consent: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'xposedornot');
  assert.deepEqual([r.body.breaches[0].title, r.body.breaches[0].breach_date, r.body.breaches[0].pwn_count, r.body.breaches[0].is_verified], ['ExampleShop', '2021', 12000, true]);
  assert.deepEqual(r.body.breaches[0].data_classes, ['Email addresses', 'Passwords', 'Phone numbers']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.xposedornot.com/v1/breach-analytics?email=${encodeURIComponent(u.email)}`);
  const { rows } = await env.ownerPool.query("SELECT details::text AS d FROM audit_events WHERE action = 'breach_check.email'");
  assert.ok(rows.length && rows.every((x) => !x.d.includes(u.email) && x.d.includes('xposedornot')));
});

test('not found (200 with nulls, or 404), rate limit and bad bodies', async () => {
  mode = 'null'; assert.deepEqual((await u.c.post(`${base}/breach-check/email`, { consent: true })).body.breaches, []);
  mode = '404'; assert.deepEqual((await u.c.post(`${base}/breach-check/email`, { consent: true })).body.breaches, []);
  mode = 'bad'; assert.equal((await u.c.post(`${base}/breach-check/email`, { consent: true })).status, 503);
  mode = '429'; const r = await u.c.post(`${base}/breach-check/email`, { consent: true }); // 5th call: still under our own 5/min limit
  assert.deepEqual([r.status, r.body.error.message.includes('XposedOrNot')], [429, true]);
});

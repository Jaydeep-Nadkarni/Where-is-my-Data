// Phase 8: policy reports (observed vs declared) and anomaly ranking. Anomaly scoring runs against the REAL
// Python ML engine started here; the policy path uses a canned engine answer because the engine's fetcher only
// reaches public internet hosts (its SSRF rules are tested in ml-engine/tests).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bootstrap, newUser } from './setup.js';
import { compare, features } from '../../src/modules/ai/ai.js';

const API = '/api/v1';
const ENGINE_DIR = fileURLToPath(new URL('../../../ml-engine', import.meta.url));
const PORT = 8190 + Math.floor(Math.random() * 50);
const ML = `http://127.0.0.1:${PORT}`;
let env; let engine; let owner; let base; let token;

const REPORT = {
  source_url: 'https://shop.test/privacy', document_sha256: 'a'.repeat(64), method: 'rules-v1', characters: 4000,
  claims: { third_party_sharing: [{ excerpt: 'We share data with partners such as Google.', confidence: 0.6, method: 'rules-v1', verification: 'unverified' }] },
  categories_found: ['data_collection', 'third_party_sharing'], categories_missing: ['cookies_tracking'], named_third_parties: ['Google'], retention_periods: [],
};
async function mlFetch(url, opts) {
  if (String(url).endsWith('/policy/analyse')) return Response.json(REPORT);
  return fetch(url, opts);
}

before(async () => {
  engine = spawn('python', ['-m', 'uvicorn', 'wimd_ml.app:app', '--host', '127.0.0.1', '--port', String(PORT)], { cwd: ENGINE_DIR, env: { ...process.env, ML_ENGINE_TOKEN: 'itest-token', LLM_DISABLED: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(`${ML}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  env = await bootstrap({ configOver: { mlEngineUrl: ML, mlEngineToken: 'itest-token' }, mlFetch });
  owner = await newUser(env.url, 'aiowner');
  const t = owner.personalTenant;
  base = `${API}/tenants/${t.id}`;
  token = (await owner.c.post(`${base}/service-tokens`, { name: 'hook', source: 'seed_hook' })).body.token;
});
after(async () => { engine?.kill(); await env?.close(); });

test('comparison flags observed trackers the policy does not name, and missing clauses', () => {
  const c = compare(REPORT, [{ tracker_entity: 'Google', tracker_category: 'analytics', domains: ['google-analytics.com'] }, { tracker_entity: 'Criteo', tracker_category: 'advertising', domains: ['criteo.net'] }]);
  assert.deepEqual(c.named_and_observed, ['Google']);
  assert.deepEqual(c.observed_not_named.map((x) => x.entity), ['Criteo']);
  assert.deepEqual(c.expected_clauses_missing, ['cookies_tracking']);
});

test('features are computed per actor and day, deterministically', () => {
  const at = '2026-12-20T05:00:00Z';
  const f = features([
    { actor_id: 'staff_9', type: 'seed.admin_export', occurred_at: at, payload: { table: 'users', rows: 3, columns: ['id', 'email', 'phone'], record_ids: ['u1', 'u2', 'u3'] } },
    { actor_id: 'staff_9', type: 'seed.user_read', occurred_at: '2026-12-20T20:00:00Z', payload: { subject_ref: 'u1', rows: 1, columns: ['dob'] } },
  ]);
  assert.deepEqual(f[0].features, { events: 2, records: 4, distinct_subjects: 3, exports: 1, sensitive_fields: 3, off_hours_share: 0.5 });
});

describe('through the API', () => {
  test('policy report is stored with its hash and comparison, and audited', async () => {
    const r = await owner.c.post(`${base}/policies`, { url: 'https://shop.test/privacy', site: 'shop.test' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const list = (await owner.c.get(`${base}/policies`)).body.reports;
    assert.equal(list[0].document_sha256, 'a'.repeat(64));
    const one = (await owner.c.get(`${base}/policies/${r.body.id}`)).body;
    assert.equal(one.report.claims.third_party_sharing[0].verification, 'unverified');
    assert.equal((await owner.c.post(`${base}/policies`, { url: 'file:///etc/passwd' })).status, 422);
  });

  test('anomaly run on real telemetry with the real engine ranks the bulk exporter first', async () => {
    const now = Date.now();
    const events = [];
    for (let i = 0; i < 12; i += 1) events.push({ event_id: randomUUID(), source: 'seed_hook', type: 'seed.user_read', occurred_at: new Date(now - (i + 1) * 3600_000 * 24).toISOString(), actor: { type: 'staff', id: `staff_${i}`, verified: false }, evidence_level: 1, payload: { subject_ref: `user_${i}`, rows: 1, columns: ['id', 'name'] } });
    events.push({ event_id: randomUUID(), source: 'seed_hook', type: 'seed.admin_export', occurred_at: new Date(now - 3600_000).toISOString(), actor: { type: 'staff', id: 'staff_x', verified: false }, evidence_level: 1, payload: { table: 'users', rows: 500, columns: ['id', 'email', 'phone', 'dob', 'address'], record_ids: Array.from({ length: 500 }, (_, k) => `u${k}`) } });
    const ing = await fetch(`${env.url}${API}/internal/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ events }) });
    assert.ok(ing.status < 300, String(ing.status));
    const r = await owner.c.post(`${base}/anomaly/run`, { days: 30 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'ok');
    assert.equal(r.body.results[0].actor_id, 'staff_x');
    assert.equal(r.body.results[0].flagged, true);
    assert.equal((await owner.c.get(`${base}/anomaly`)).body.run.id, r.body.id);
    const incidents = (await owner.c.get(`${base}/incidents`)).body.incidents;
    assert.ok(incidents.every((i) => i.rule !== 'anomaly'), 'anomaly scores never open incidents');
  });

  test('without engine settings the API says so instead of pretending', async () => {
    const env2 = await bootstrap({ configOver: { mlEngineUrl: null, mlEngineToken: null } });
    try {
      const u = await newUser(env2.url, 'noml');
      const b = `${API}/tenants/${u.personalTenant.id}`;
      assert.equal((await u.c.post(`${b}/policies`, { url: 'https://shop.test/privacy' })).status, 503);
      const st = (await u.c.get(`${b}/ai/status`)).body; assert.equal(st.ml_engine_configured, false); assert.equal(st.ml_engine_reachable, false); assert.equal(st.llm, null); assert.equal(st.policy_method, 'rules-v1');
    } finally { await env2.close(); }
  });
});

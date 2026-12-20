// D55: user panel for the seed app's customers, deletion requests decided by the owner, simulated breach emails.
// Runs on a scratch copy of the seed data.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { bootstrap, newUser, client } from './setup.js';
import { copySeed } from './seedHarness.js';

const API = '/api/v1';
let env; let owner; let base; let seed;
const sql = (q, ...p) => { const d = new DatabaseSync(join(seed.dir, 'shop.db'), { readOnly: true }); try { return d.prepare(q).all(...p); } finally { d.close(); } };
const emailOf = (ref) => sql('SELECT email FROM users WHERE id = ?', ref)[0].email;

async function signIn(email) {
  const c = client(env.url);
  const s = await c.post(`${API}/portal/auth/start`, { email });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const v = await c.post(`${API}/portal/auth/verify`, { email, code: s.body.code });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  let csrf = v.body.csrf_token;
  const get = async (p) => { const r = await c.get(p); if (r.body?.csrf_token) csrf = r.body.csrf_token; return r; };
  return { c: { ...c, get, post: c.post }, post: (p, b = {}) => c.post(API + p, b, { 'x-portal-csrf': csrf }) };
}

before(async () => {
  env = await bootstrap();
  owner = await newUser(env.url, 'portalowner');
  base = `${API}/tenants/${owner.personalTenant.id}`;
  seed = copySeed();
  env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
});
after(async () => { await env?.close(); seed?.remove(); });

describe('signing in', () => {
  test('a customer signs in with a simulated code and sees only their own data', async () => {
    const p = await signIn(emailOf('user_402'));
    const me = await p.c.get(`${API}/portal/me`);
    assert.equal(me.status, 200);
    assert.equal(me.body.ref, 'user_402');
    assert.equal(me.body.simulated_sign_in, true);
    assert.equal(me.body.profile.id, 'user_402');
    assert.equal(me.body.orders.length, 5);
    assert.ok(me.body.stored_in.total > 0);
    assert.ok(!JSON.stringify(me.body).includes('user_401'));
  });

  test('wrong codes are refused, and a code locks after 5 tries; codes are stored as digests', async () => {
    const email = emailOf('user_010');
    const c = client(env.url);
    const s = await c.post(`${API}/portal/auth/start`, { email });
    const wrong = s.body.code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i += 1) assert.equal((await c.post(`${API}/portal/auth/verify`, { email, code: wrong })).status, 401);
    assert.equal((await c.post(`${API}/portal/auth/verify`, { email, code: s.body.code })).status, 401);
    const { rows } = await env.ownerPool.query('SELECT code_hash FROM portal_codes');
    assert.ok(rows.every((r) => !r.code_hash.toString().includes(s.body.code)));
  });

  test('unknown emails, no session and missing CSRF are refused', async () => {
    assert.equal((await client(env.url).post(`${API}/portal/auth/start`, { email: 'nobody@example.test' })).status, 404);
    assert.equal((await client(env.url).get(`${API}/portal/me`)).status, 401);
    const p = await signIn(emailOf('user_011'));
    assert.equal((await p.c.post(`${API}/portal/requests`, { kind: 'deletion' }, { 'x-portal-csrf': 'nope' })).status, 403);
    // An admin session token is not a panel session.
    assert.equal((await owner.c.get(`${API}/portal/me`)).status, 401);
  });
});

describe('deletion requests', () => {
  test('customer asks, owner approves, the data is deleted and the customer is told', async () => {
    const p = await signIn(emailOf('user_402'));
    const r = await p.post('/portal/requests', { kind: 'deletion', reason: 'I no longer use the shop' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(new Date(r.body.due_at) - Date.now() > 89 * 86400_000);
    assert.equal((await p.post('/portal/requests', { kind: 'deletion' })).status, 409); // one open request

    const list = (await owner.c.get(`${base}/subject-requests`)).body.requests;
    const req = list.find((x) => x.subject_ref === 'user_402' && x.status === 'pending');
    assert.ok(req);
    assert.equal((await owner.c.post(`${base}/subject-requests/${req.id}/decide`, { decision: 'approve', confirm: 'user_40' })).status, 422);
    assert.notEqual(emailOf('user_402'), null); // nothing happened yet
    const d = await owner.c.post(`${base}/subject-requests/${req.id}/decide`, { decision: 'approve', confirm: 'user_402' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    assert.equal(d.body.status, 'completed');
    assert.equal(emailOf('user_402'), null);
    assert.equal((await owner.c.post(`${base}/subject-requests/${req.id}/decide`, { decision: 'approve', confirm: 'user_402' })).status, 409);

    const me = (await p.c.get(`${API}/portal/me`)).body; // the existing session still shows the outcome
    assert.equal(me.requests[0].status, 'completed');
    assert.equal(me.messages[0].subject_line, 'Your data has been deleted');
    assert.equal(me.messages[0].simulated, true);
    assert.equal(me.profile.email, null);
  });

  test('rejection needs a reason; customers can withdraw an open request', async () => {
    const p = await signIn(emailOf('user_020'));
    const r = (await p.post('/portal/requests', { kind: 'deletion' })).body;
    assert.equal((await owner.c.post(`${base}/subject-requests/${r.id}/decide`, { decision: 'reject' })).status, 422);
    assert.equal((await p.post(`/portal/requests/${r.id}/withdraw`)).status, 200);
    assert.equal((await owner.c.post(`${base}/subject-requests/${r.id}/decide`, { decision: 'reject', note: 'x' })).status, 409);
    assert.notEqual(emailOf('user_020'), null);
  });
});

describe('simulated breach emails', () => {
  let incidentId;
  before(async () => {
    const now = new Date().toISOString();
    incidentId = (await env.ownerPool.query(
      `INSERT INTO incidents (tenant_id, rule, dedup_key, status, severity, confidence, title, detection_reason, source, actor_id, actor_verified, resource, fields, record_count, first_seen, last_seen)
       VALUES ($1,'bulk_export','k1','INVESTIGATING','high',0.9,'Bulk export of users','500 user rows exported at once','seed_hook','staff_9',false,'users','{email,phone}',500,$2,$2) RETURNING id`,
      [owner.personalTenant.id, now])).rows[0].id;
    await env.ownerPool.query(`INSERT INTO incident_affected_subjects (tenant_id, incident_id, subject_ref, fields, basis) VALUES
      ($1,$2,'user_030','{email,phone}','users row exported'), ($1,$2,'user_031','{email}','users row exported')`, [owner.personalTenant.id, incidentId]);
  });

  test('nothing is sent until a person confirms the incident', async () => {
    assert.equal((await owner.c.post(`${base}/incidents/${incidentId}/notify`)).status, 409);
  });

  test('after confirmation each affected person gets one notice in their panel, with what DPDPA asks a notice to say', async () => {
    assert.equal((await owner.c.post(`${base}/incidents/${incidentId}/transition`, { to: 'CONFIRMED', note: 'Checked the export log' })).status, 200);
    const n = await owner.c.post(`${base}/incidents/${incidentId}/notify`);
    assert.equal(n.status, 200, JSON.stringify(n.body));
    assert.deepEqual([n.body.affected, n.body.sent, n.body.simulated], [2, 2, true]);
    assert.equal((await owner.c.post(`${base}/incidents/${incidentId}/notify`)).body.sent, 0); // once per person
    const p = await signIn(emailOf('user_030'));
    const msg = (await p.c.get(`${API}/portal/me`)).body.messages.find((m) => m.kind === 'breach_notice');
    for (const part of ['What happened', 'What data of yours was involved: email, phone', 'Likely impact', 'What we have done', 'Contact']) assert.ok(msg.body.includes(part), part);
    assert.equal((await p.post(`/portal/messages/${msg.id}/read`)).status, 200);
    assert.equal((await owner.c.get(`${base}/incidents/${incidentId}/notifications`)).body.read, 1);
  });
});

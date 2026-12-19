// Phase 2 integration tests against real PostgreSQL (as the restricted wimd_app role) and Redis.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bootstrap, client, newUser, REDIS_URL } from './setup.js';
import { withTenant } from '../../src/db/context.js';

let env;
before(async () => { env = await bootstrap(); });
after(async () => { await env?.close(); });

const API = '/api/v1';
const enterprise = async (u, name = 'Acme') => {
  const r = await u.c.post(`${API}/tenants`, { name, mode: 'enterprise' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const envelope = (over = {}) => ({
  event_id: randomUUID(), source: 'seed_hook', type: 'seed.user_read', occurred_at: new Date().toISOString(),
  actor: { type: 'staff', id: 'staff_1', verified: true }, evidence_level: 3, payload: { user_id: 'user_402', rows: 1 }, ...over,
});

describe('authentication', () => {
  test('register creates a user and a personal workspace; validation and duplicates handled', async () => {
    const c = client(env.url);
    const email = `reg.${Date.now()}@example.test`;
    let r = await c.post(`${API}/auth/register`, { email, password: 'short', display_name: 'X' });
    assert.equal(r.status, 422);
    r = await c.post(`${API}/auth/register`, { email, password: 'long enough password', display_name: 'X', role: 'owner' });
    assert.equal(r.status, 422, 'unknown fields rejected');
    r = await c.post(`${API}/auth/register`, { email: email.toUpperCase(), password: 'long enough password', display_name: 'X' });
    assert.equal(r.status, 201);
    assert.equal(r.body.user.email, email);
    assert.equal(r.body.personal_tenant.mode, 'personal');
    assert.equal(r.body.user.password_hash, undefined);
    r = await c.post(`${API}/auth/register`, { email, password: 'another long password', display_name: 'Y' });
    assert.equal(r.status, 409);
    const { rows } = await env.ownerPool.query('SELECT password_hash FROM users WHERE email = $1', [email]);
    assert.match(rows[0].password_hash, /^scrypt\$/);
  });

  test('login: generic error for wrong password and unknown email; secure cookie on success', async () => {
    const u = await newUser(env.url, 'login');
    const c = client(env.url);
    const bad = await c.post(`${API}/auth/login`, { email: u.email, password: 'wrong password here' });
    const unknown = await c.post(`${API}/auth/login`, { email: `nobody.${Date.now()}@example.test`, password: 'whatever password' });
    assert.equal(bad.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(bad.body.error.message, unknown.body.error.message);

    const res = await fetch(`${env.url}${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.password }) });
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /^wimd_session=wimd_s_/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\/api/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { rows } = await env.ownerPool.query('SELECT count(*)::int n FROM sessions WHERE token_hash = sha256(convert_to($1, \'UTF8\'))', [cookie.split(';')[0].split('=')[1]]);
    assert.equal(rows[0].n, 1, 'only the token hash is stored');
  });

  test('protected routes reject missing, forged and logged-out sessions', async () => {
    assert.equal((await client(env.url).get(`${API}/auth/me`)).status, 401);
    const forged = client(env.url); forged.cookie = 'wimd_session=wimd_s_forgedforgedforgedforgedforgedforgedforg';
    assert.equal((await forged.get(`${API}/auth/me`)).status, 401);

    const u = await newUser(env.url, 'logout');
    const me = await u.c.get(`${API}/auth/me`);
    assert.equal(me.status, 200);
    assert.equal(me.body.tenants.length, 1);
    const oldCookie = u.c.cookie;
    assert.equal((await u.c.post(`${API}/auth/logout`)).status, 204);
    const replay = client(env.url); replay.cookie = oldCookie;
    assert.equal((await replay.get(`${API}/auth/me`)).status, 401, 'session destroyed server-side');
  });

  test('expired and idle sessions are rejected', async () => {
    const u = await newUser(env.url, 'expiry');
    await env.ownerPool.query("UPDATE sessions SET last_seen_at = now() - interval '31 minutes' WHERE user_id = $1", [u.user.id]);
    assert.equal((await u.c.get(`${API}/auth/me`)).status, 401);
    await u.c.post(`${API}/auth/login`, { email: u.email, password: u.password });
    await env.ownerPool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [u.user.id]);
    assert.equal((await u.c.get(`${API}/auth/me`)).status, 401);
  });

  test('CSRF token and Origin are required for state-changing requests', async () => {
    const u = await newUser(env.url, 'csrf');
    let r = await u.c.post(`${API}/tenants`, { name: 'NoToken', mode: 'enterprise' }, { 'x-csrf-token': '' });
    assert.equal(r.status, 403);
    r = await u.c.post(`${API}/tenants`, { name: 'WrongToken', mode: 'enterprise' }, { 'x-csrf-token': 'not-the-token' });
    assert.equal(r.status, 403);
    r = await u.c.post(`${API}/tenants`, { name: 'EvilOrigin', mode: 'enterprise' }, { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    r = await u.c.post(`${API}/tenants`, { name: 'Good', mode: 'enterprise' }, { origin: 'http://localhost:5173' });
    assert.equal(r.status, 201);
  });

  test('login is rate limited per email', async () => {
    const u = await newUser(env.url, 'ratelimit');
    const c = client(env.url);
    const statuses = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await c.post(`${API}/auth/login`, { email: u.email, password: 'wrong password here' })).status);
    assert.deepEqual(statuses.slice(0, 9), Array(9).fill(401));
    const last = await c.post(`${API}/auth/login`, { email: u.email, password: u.password });
    assert.equal(last.status, 429);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
  });
});

describe('tenants and roles', () => {
  test('non-members cannot see a tenant or its data (404, not 403)', async () => {
    const a = await newUser(env.url, 'alice');
    const b = await newUser(env.url, 'bob');
    const t = await enterprise(a);
    for (const p of [`/tenants/${t.id}`, `/tenants/${t.id}/audit/events`, `/tenants/${t.id}/audit/verify`, `/tenants/${t.id}/events`, `/tenants/${t.id}/members`]) {
      assert.equal((await b.c.get(API + p)).status, 404, p);
    }
    assert.equal((await b.c.get(`${API}/tenants/${a.personalTenant.id}`)).status, 404);
    assert.equal((await b.c.get(`${API}/tenants/not-a-uuid`)).status, 404);
    assert.equal((await b.c.post(`${API}/tenants/${t.id}/members`, { email: b.email, role: 'owner' })).status, 404, 'cannot add self to foreign tenant');
  });

  test('role hierarchy is enforced', async () => {
    const owner = await newUser(env.url, 'owner');
    const admin = await newUser(env.url, 'admin');
    const viewer = await newUser(env.url, 'viewer');
    const t = await enterprise(owner, 'Roles Ltd');
    assert.equal((await owner.c.post(`${API}/tenants/${t.id}/members`, { email: admin.email, role: 'admin' })).status, 201);
    assert.equal((await admin.c.post(`${API}/tenants/${t.id}/members`, { email: viewer.email, role: 'viewer' })).status, 201);
    assert.equal((await owner.c.post(`${API}/tenants/${t.id}/members`, { email: viewer.email, role: 'viewer' })).status, 409, 'already a member');

    assert.equal((await viewer.c.get(`${API}/tenants/${t.id}`)).status, 200);
    assert.equal((await viewer.c.get(`${API}/tenants/${t.id}/members`)).status, 403);
    assert.equal((await viewer.c.get(`${API}/tenants/${t.id}/audit/events`)).status, 403);
    assert.equal((await viewer.c.post(`${API}/tenants/${t.id}/audit/checkpoints`)).status, 403);
    assert.equal((await viewer.c.del(`${API}/tenants/${t.id}/members/${admin.user.id}`)).status, 403);

    assert.equal((await admin.c.patch(`${API}/tenants/${t.id}/members/${viewer.user.id}`, { role: 'admin' })).status, 403, 'admin cannot create admins');
    assert.equal((await admin.c.patch(`${API}/tenants/${t.id}/members/${owner.user.id}`, { role: 'viewer' })).status, 403, 'admin cannot demote owner');
    assert.equal((await admin.c.patch(`${API}/tenants/${t.id}/members/${viewer.user.id}`, { role: 'analyst' })).status, 200);
    assert.equal((await viewer.c.get(`${API}/tenants/${t.id}/audit/events`)).status, 200, 'analyst can read audit');

    assert.equal((await owner.c.patch(`${API}/tenants/${t.id}/members/${owner.user.id}`, { role: 'admin' })).status, 409, 'last owner kept');
    assert.equal((await owner.c.del(`${API}/tenants/${t.id}/members/${owner.user.id}`)).status, 409);
    assert.equal((await viewer.c.del(`${API}/tenants/${t.id}/members/${viewer.user.id}`)).status, 204, 'members may leave');
    assert.equal((await viewer.c.get(`${API}/tenants/${t.id}`)).status, 404);
  });

  test('personal workspaces stay single-member and cannot hold service tokens', async () => {
    const a = await newUser(env.url, 'solo');
    const b = await newUser(env.url, 'other');
    assert.equal((await a.c.post(`${API}/tenants/${a.personalTenant.id}/members`, { email: b.email, role: 'viewer' })).status, 409);
    assert.equal((await a.c.post(`${API}/tenants/${a.personalTenant.id}/service-tokens`, { name: 'x', source: 'seed_hook' })).status, 409);
    assert.equal((await a.c.post(`${API}/tenants`, { name: 'Second personal', mode: 'personal' })).status, 422);
  });
});

describe('row-level security (database layer)', () => {
  test('wimd_app sees only the tenant set in context and cannot write elsewhere', async () => {
    const a = await newUser(env.url, 'rlsA');
    const b = await newUser(env.url, 'rlsB');
    const ta = await enterprise(a, 'RLS A');
    const tb = await enterprise(b, 'RLS B');
    const none = await env.appPool.query('SELECT count(*)::int n FROM audit_events');
    assert.equal(none.rows[0].n, 0, 'no context -> no rows');
    const onlyA = await withTenant(env.appPool, ta.id, (c) => c.query('SELECT DISTINCT tenant_id FROM audit_events'));
    assert.deepEqual(onlyA.rows.map((r) => r.tenant_id), [ta.id]);
    await assert.rejects(
      withTenant(env.appPool, ta.id, (c) => c.query(
        "INSERT INTO ingested_events (event_id, tenant_id, source, type, occurred_at, actor_type, actor_id, actor_verified, payload) VALUES (gen_random_uuid(), $1, 'seed_hook', 'x.y', now(), 'staff', 's', false, '{}')", [tb.id],
      )),
      /row-level security/,
    );
  });

  test('wimd_app cannot update, delete or truncate the audit log', async () => {
    const a = await newUser(env.url, 'ao');
    await assert.rejects(withTenant(env.appPool, a.personalTenant.id, (c) => c.query("UPDATE audit_events SET action = 'x.y'")), /permission denied/);
    await assert.rejects(withTenant(env.appPool, a.personalTenant.id, (c) => c.query('DELETE FROM audit_events')), /permission denied/);
    await assert.rejects(env.appPool.query('TRUNCATE audit_events'), /permission denied/);
  });
});

describe('audit chain', () => {
  test('records tenant actions and verifies cleanly', async () => {
    const owner = await newUser(env.url, 'auditor');
    const t = await enterprise(owner, 'Audit Co');
    const events = (await owner.c.get(`${API}/tenants/${t.id}/audit/events`)).body.events;
    assert.deepEqual(events.map((e) => e.action), ['tenant.created', 'tenant.member_added']);
    assert.deepEqual(events.map((e) => e.seq), [1, 2]);
    assert.doesNotMatch(JSON.stringify(events), new RegExp(owner.email.replace('.', '\\.')), 'no emails in the audit log');
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.equal(v.valid, true, JSON.stringify(v));
    assert.equal(v.entries_verified, 2);
  });

  test('concurrent appends keep a contiguous, valid chain', async () => {
    const owner = await newUser(env.url, 'concurrent');
    const t = await enterprise(owner, 'Busy Co');
    const { audit } = env.app.locals.services;
    await Promise.all(Array.from({ length: 25 }, (_, i) => withTenant(env.appPool, t.id, (c) => audit.append(c, {
      tenantId: t.id, actor: { type: 'system', id: 'test' }, action: 'test.parallel_write', details: { i },
    }))));
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.equal(v.valid, true, JSON.stringify(v.problems));
    assert.equal(v.entries_verified, 27);
  });

  test('detects modified content', async () => {
    const owner = await newUser(env.url, 'tamper1');
    const t = await enterprise(owner, 'Tamper One');
    await tamper(`UPDATE audit_events SET details = '{"mode":"personal"}' WHERE tenant_id = $1 AND seq = 1`, [t.id]);
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.equal(v.valid, false);
    assert.deepEqual(v.problems[0], { seq: 1, reason: 'content_modified' });
  });

  test('detects a deleted middle entry', async () => {
    const owner = await newUser(env.url, 'tamper2');
    const t = await enterprise(owner, 'Tamper Two');
    await owner.c.post(`${API}/tenants/${t.id}/audit/checkpoints`);
    await tamper('DELETE FROM audit_events WHERE tenant_id = $1 AND seq = 2', [t.id]);
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.equal(v.valid, false);
    assert.equal(v.problems[0].reason, 'missing_or_reordered_entry');
  });

  test('signed checkpoint exposes deletion of the tail even if the head row is rewritten', async () => {
    const owner = await newUser(env.url, 'tamper3');
    const t = await enterprise(owner, 'Tamper Three');
    const cp = await owner.c.post(`${API}/tenants/${t.id}/audit/checkpoints`);
    assert.equal(cp.status, 201);
    assert.equal(cp.body.up_to_seq, 2);
    assert.equal((await owner.c.post(`${API}/tenants/${t.id}/audit/checkpoints`)).status, 201, 'new head (checkpoint entry) gets a new checkpoint');
    assert.equal((await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body.valid, true);
    // Attacker removes entries 2..4 and rewinds the head so the remaining chain is self-consistent.
    await tamper(`DELETE FROM audit_events WHERE tenant_id = $1 AND seq >= 2;
      UPDATE audit_chain_heads SET seq = 1, head_hash = (SELECT hash FROM audit_events WHERE tenant_id = $1 AND seq = 1) WHERE tenant_id = $1`, [t.id], true);
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.equal(v.valid, false);
    assert.ok(v.problems.some((p) => p.reason === 'entries_missing_after_checkpoint'), JSON.stringify(v.problems));
  });

  test('detects a forged checkpoint signature', async () => {
    const owner = await newUser(env.url, 'tamper4');
    const t = await enterprise(owner, 'Tamper Four');
    await owner.c.post(`${API}/tenants/${t.id}/audit/checkpoints`);
    await tamper("UPDATE audit_checkpoints SET signature = encode(sha512(convert_to('x','UTF8')), 'base64') WHERE tenant_id = $1", [t.id]);
    const v = (await owner.c.get(`${API}/tenants/${t.id}/audit/verify`)).body;
    assert.ok(v.problems.some((p) => p.reason === 'checkpoint_bad_signature'));
  });

  // Simulates an attacker with direct superuser database access (bypasses triggers and grants).
  async function tamper(sql, params, multi = false) {
    const c = await env.ownerPool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL session_replication_role = 'replica'");
      if (multi) for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) await c.query(s, params);
      else await c.query(sql, params);
      await c.query('COMMIT');
    } finally { c.release(); }
  }
});

describe('event ingest', () => {
  test('service token lifecycle and idempotent, tenant-scoped ingest', async () => {
    const owner = await newUser(env.url, 'ingest');
    const other = await newUser(env.url, 'ingestOther');
    const t = await enterprise(owner, 'Ingest Co');
    const t2 = await enterprise(other, 'Other Co');
    const created = await owner.c.post(`${API}/tenants/${t.id}/service-tokens`, { name: 'seed hook', source: 'seed_hook' });
    assert.equal(created.status, 201);
    const token = created.body.token;
    assert.match(token, /^wimd_st_/);
    const listed = await owner.c.get(`${API}/tenants/${t.id}/service-tokens`);
    assert.equal(listed.body.service_tokens[0].token, undefined, 'token never shown again');

    const send = (body, tok = token) => fetch(`${env.url}${API}/internal/events`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

    assert.equal((await send({ events: [envelope()] }, 'wimd_st_bogus')).status, 401);
    assert.equal((await fetch(`${env.url}${API}/internal/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"events":[]}' })).status, 401);

    const e1 = envelope();
    let r = await send({ events: [e1, envelope({ type: 'seed.admin_export', payload: { table: 'users', rows: 500 } })] });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body, { accepted: 2, duplicates: 0 });
    r = await send({ events: [e1] });
    assert.deepEqual(r.body, { accepted: 0, duplicates: 1 }, 'idempotent by event_id');
    assert.equal((await send({ events: [envelope({ source: 'desktop' })] })).status, 403, 'source bound to token');
    assert.equal((await send({ events: [{ ...envelope(), event_id: 'nope' }] })).status, 422);
    assert.equal((await send({ events: [] })).status, 422);

    const mine = await owner.c.get(`${API}/tenants/${t.id}/events`);
    assert.equal(mine.body.events.length, 2);
    assert.ok(mine.body.events.every((e) => e.actor_verified === false), 'integration actor claims are never marked verified');
    assert.equal((await other.c.get(`${API}/tenants/${t2.id}/events`)).body.events.length, 0, 'not visible to other tenants');

    assert.equal((await owner.c.del(`${API}/tenants/${t.id}/service-tokens/${created.body.id}`)).status, 204);
    assert.equal((await send({ events: [envelope()] })).status, 401, 'revoked token rejected');
    const actions = (await owner.c.get(`${API}/tenants/${t.id}/audit/events`)).body.events.map((e) => e.action);
    assert.ok(actions.includes('service_token.created') && actions.includes('service_token.revoked'));
  });
});

describe('dependency failure', () => {
  test('auth endpoints fail closed (503) when Redis is unavailable', async () => {
    const u = new URL(REDIS_URL); u.password = 'wrong-password';
    const broken = await bootstrapBrokenRedis(u.toString());
    try {
      const r = await client(broken.url).post(`${API}/auth/login`, { email: 'a@example.test', password: 'whatever password' });
      assert.equal(r.status, 503);
    } finally { await broken.close(); }
  });
});

// A second app instance sharing the test DB but pointing at a Redis it cannot authenticate to.
async function bootstrapBrokenRedis(redisUrl) {
  const { createApp } = await import('../../src/app.js');
  const { createRedis } = await import('../../src/db/redis.js');
  const { createLogger } = await import('../../src/utils/logger.js');
  const { testConfig } = await import('../helpers.js');
  const redis = createRedis(redisUrl);
  const app = createApp({ config: testConfig(), pool: env.appPool, redis, logger: createLogger({ level: 'silent' }), signer: env.signer });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: async () => { await new Promise((r) => server.close(r)); redis.disconnect(); } };
}

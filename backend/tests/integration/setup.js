// Shared setup for integration tests: a freshly created test database, migrations applied as the owner,
// an application pool running as the restricted wimd_app role, real Redis, and an in-memory signing key.
import { generateKeyPairSync } from 'node:crypto';
import pg from 'pg';
import { loadDotEnv } from '../../src/config/env.js';
import { createPool } from '../../src/db/pool.js';
import { attachLive } from '../../src/modules/live/live.js';
import { createRedis } from '../../src/db/redis.js';
import { migrateUp } from '../../src/db/migrator.js';
import { loadSigner } from '../../src/modules/audit/chain.js';
import { createLogger } from '../../src/utils/logger.js';
import { createApp } from '../../src/app.js';
import { testConfig } from '../helpers.js';

loadDotEnv();
export const TEST_DB_URL = process.env.TEST_DATABASE_URL;
// Tests use Redis logical DB 15 so rate-limit counters never touch the development DB.
export const REDIS_URL = process.env.REDIS_URL && Object.assign(new URL(process.env.REDIS_URL), { pathname: '/15' }).toString();
if (!TEST_DB_URL || !REDIS_URL) throw new Error('TEST_DATABASE_URL and REDIS_URL must be set (see .env.example)');
const dbName = new URL(TEST_DB_URL).pathname.slice(1);
if (!/^[a-z0-9_]*test[a-z0-9_]*$/.test(dbName)) throw new Error(`Refusing to reset "${dbName}": test database name must contain "test"`);

export const FAST_PASSWORD_PARAMS = { N: 2 ** 14, r: 8, p: 1 }; // tests only; production uses the default

export async function resetDatabase() {
  const admin = new pg.Client({ connectionString: Object.assign(new URL(TEST_DB_URL), { pathname: '/postgres' }).toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); // name validated above
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
}

export async function bootstrap({ redisUrl = REDIS_URL, configOver = {}, hibpFetch, mlFetch, llmFetch } = {}) {
  await resetDatabase();
  const ownerPool = createPool(TEST_DB_URL, { max: 3 });
  await migrateUp(ownerPool);
  const appPool = createPool(TEST_DB_URL, { max: 10, role: 'wimd_app' });
  const redis = createRedis(redisUrl);
  if (redisUrl === REDIS_URL) {
    await redis.connect();
    await redis.flushdb(); // DB 15 is reserved for tests
  }
  const { privateKey } = generateKeyPairSync('ed25519');
  const signer = loadSigner(privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const app = createApp({
    config: testConfig(configOver), pool: appPool, redis, logger: createLogger({ level: 'silent' }), signer, passwordParams: FAST_PASSWORD_PARAMS, hibpFetch, mlFetch, llmFetch,
    // Tests register many users from one IP; per-IP limits are raised, the per-email login limit stays real.
    rateLimits: { registerPerIp: { limit: 1000, windowMs: 60_000 }, loginPerIp: { limit: 1000, windowMs: 60_000 } },
  });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const { authService, tenantsService } = app.locals.services;
  const live = attachLive(server, { bus: app.locals.liveBus, authService, tenantsService, corsOrigins: testConfig(configOver).http.corsOrigins, recheckMs: 200 });
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, app, ownerPool, appPool, redis, signer,
    async close() {
      live.close();
      await new Promise((r) => server.close(r));
      await Promise.allSettled([ownerPool.end(), appPool.end()]);
      redis.disconnect();
    },
  };
}

// Minimal browser-like client: keeps the session cookie and CSRF token.
export function client(baseUrl) {
  let cookie = null;
  let csrf = null;
  async function call(method, path, body, headers = {}) {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (cookie) h.cookie = cookie;
    if (csrf && method !== 'GET' && !('x-csrf-token' in h)) h['x-csrf-token'] = csrf;
    const res = await fetch(baseUrl + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const v = setCookie.split(';')[0];
      cookie = v.endsWith('=') ? null : v;
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (json?.csrf_token) csrf = json.csrf_token;
    return { status: res.status, body: json, headers: res.headers };
  }
  return {
    get: (p, h) => call('GET', p, undefined, h),
    post: (p, b, h) => call('POST', p, b ?? {}, h),
    patch: (p, b, h) => call('PATCH', p, b, h),
    put: (p, b, h) => call('PUT', p, b, h),
    del: (p, h) => call('DELETE', p, undefined, h),
    get cookie() { return cookie; },
    set cookie(v) { cookie = v; },
    get csrf() { return csrf; },
    set csrf(v) { csrf = v; },
  };
}

let counter = 0;
export async function newUser(baseUrl, name = 'user') {
  counter += 1;
  const email = `${name}${counter}.${Date.now()}@example.test`;
  const password = 'correct horse battery staple';
  const c = client(baseUrl);
  const reg = await c.post('/api/v1/auth/register', { email, password, display_name: `${name} ${counter}` });
  if (reg.status !== 201) throw new Error(`register failed ${reg.status} ${JSON.stringify(reg.body)}`);
  const login = await c.post('/api/v1/auth/login', { email, password });
  if (login.status !== 200) throw new Error(`login failed ${login.status}`);
  return { c, email, password, user: reg.body.user, personalTenant: reg.body.personal_tenant };
}

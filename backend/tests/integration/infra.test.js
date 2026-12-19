// Requires `docker compose up -d --wait` and a .env with TEST_DATABASE_URL and REDIS_URL.
// Uses a separate database (TEST_DATABASE_URL) which it drops and recreates, never DATABASE_URL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import pg from 'pg';
import { loadDotEnv } from '../../src/config/env.js';
import { createPool } from '../../src/db/pool.js';
import { createRedis } from '../../src/db/redis.js';
import { migrateUp, status, MIGRATIONS_DIR } from '../../src/db/migrator.js';
import { startApp } from '../helpers.js';

loadDotEnv();
const testUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
if (!testUrl || !redisUrl) throw new Error('TEST_DATABASE_URL and REDIS_URL must be set (see .env.example)');
const dbName = new URL(testUrl).pathname.slice(1);
if (!/^[a-z0-9_]*test[a-z0-9_]*$/.test(dbName)) throw new Error(`Refusing to reset "${dbName}": test database name must contain "test"`);

let pool;
let redis;

before(async () => {
  const admin = new pg.Client({ connectionString: Object.assign(new URL(testUrl), { pathname: '/postgres' }).toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); // name validated above
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  pool = createPool(testUrl, { max: 5 });
  redis = createRedis(redisUrl);
});

after(async () => { await pool?.end(); redis?.disconnect(); });

test('migrations apply once, then report up to date', async () => {
  const onDisk = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  assert.ok(onDisk.length >= 3);
  const first = await migrateUp(pool);
  assert.deepEqual(first, onDisk);
  assert.deepEqual(await migrateUp(pool), []);
  const s = await status(pool);
  assert.equal(s.applied.length, onDisk.length);
  assert.equal(s.pending.length, 0);
  const { rows } = await pool.query("SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto','citext') ORDER BY 1");
  assert.deepEqual(rows.map((r) => r.extname), ['citext', 'pgcrypto']);
});

test('concurrent runners do not double-apply (advisory lock)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wimd-mig-'));
  try {
    cpSync(MIGRATIONS_DIR, dir, { recursive: true });
    writeFileSync(join(dir, '9001_probe.sql'), 'CREATE TABLE lock_probe (id int); SELECT pg_sleep(0.3);');
    const results = await Promise.all([migrateUp(pool, { dir }), migrateUp(pool, { dir })]);
    assert.equal(results.flat().filter((f) => f === '9001_probe.sql').length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});

test('an edited, already-applied migration is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wimd-mig-'));
  try {
    cpSync(MIGRATIONS_DIR, dir, { recursive: true });
    writeFileSync(join(dir, '9001_probe.sql'), 'CREATE TABLE lock_probe (id int, sneaky text);');
    await assert.rejects(migrateUp(pool, { dir }), /modified after being applied/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('a failing migration rolls back completely', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wimd-mig-'));
  try {
    cpSync(MIGRATIONS_DIR, dir, { recursive: true });
    writeFileSync(join(dir, '9001_probe.sql'), 'CREATE TABLE lock_probe (id int); SELECT pg_sleep(0.3);');
    writeFileSync(join(dir, '9002_broken.sql'), 'CREATE TABLE half_done (id int); SELECT * FROM does_not_exist;');
    await assert.rejects(migrateUp(pool, { dir }), /9002_broken.sql failed/);
    const { rows } = await pool.query("SELECT to_regclass('half_done') AS t, (SELECT count(*) FROM schema_migrations WHERE version='9002')::int AS n");
    assert.equal(rows[0].t, null);
    assert.equal(rows[0].n, 0);
  } finally { rmSync(dir, { recursive: true }); }
});

test('append-only trigger helper rejects UPDATE and DELETE', async () => {
  await pool.query('CREATE TABLE ao_probe (id int); INSERT INTO ao_probe VALUES (1);');
  await pool.query('CREATE TRIGGER ao_probe_guard BEFORE UPDATE OR DELETE ON ao_probe FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation()');
  await assert.rejects(pool.query('UPDATE ao_probe SET id = 2'), /append-only/);
  await assert.rejects(pool.query('DELETE FROM ao_probe'), /append-only/);
  await pool.query('INSERT INTO ao_probe VALUES (2)');
  assert.equal((await pool.query('SELECT count(*)::int n FROM ao_probe')).rows[0].n, 2);
});

test('readiness is 200 against real PostgreSQL and Redis', async () => {
  const s = await startApp({ pool, redis });
  try {
    const r = await fetch(`${s.url}/api/v1/health/ready`);
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.equal(body.checks.database.status, 'up');
    assert.ok(body.checks.database.migrations_applied >= 1);
    assert.equal(body.checks.redis.status, 'up');
  } finally { await s.close(); }
});

test('readiness is 503 when Redis credentials are wrong', async () => {
  const u = new URL(redisUrl); u.password = 'wrong-password';
  const bad = createRedis(u.toString());
  const s = await startApp({ pool, redis: bad });
  try {
    const r = await fetch(`${s.url}/api/v1/health/ready`);
    assert.equal(r.status, 503);
    assert.equal((await r.json()).checks.redis.status, 'down');
  } finally { await s.close(); bad.disconnect(); }
});

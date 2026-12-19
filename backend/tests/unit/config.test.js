import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/config/index.js';

const base = { DATABASE_URL: 'postgres://u:secretpw@127.0.0.1:5432/db', REDIS_URL: 'redis://:pw@127.0.0.1:6379/0' };

test('loads valid config with defaults and is frozen', () => {
  const c = loadConfig(base);
  assert.equal(c.http.port, 4000);
  assert.equal(c.http.host, '127.0.0.1');
  assert.equal(Object.isFrozen(c), true);
});

test('rejects missing or malformed URLs and never echoes values', () => {
  assert.throws(() => loadConfig({ REDIS_URL: base.REDIS_URL }), /DATABASE_URL/);
  assert.throws(() => loadConfig({ ...base, DATABASE_URL: 'mysql://x' }), /DATABASE_URL/);
  try { loadConfig({ ...base, BACKEND_PORT: '99999' }); assert.fail('should throw'); }
  catch (e) { assert.match(e.message, /BACKEND_PORT/); assert.doesNotMatch(e.message, /secretpw/); }
});

test('refuses placeholder credentials in production', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u:change_me@h/db', REDIS_URL: base.REDIS_URL }), /placeholder/);
});

test('parses CORS origin list', () => {
  assert.deepEqual([...loadConfig({ ...base, CORS_ORIGINS: 'http://a, http://b ,' }).http.corsOrigins], ['http://a', 'http://b']);
});

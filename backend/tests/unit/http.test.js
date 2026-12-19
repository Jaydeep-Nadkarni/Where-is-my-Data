import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { ApiError } from '@wimd/schemas';
import { startApp, fakePool, fakeRedis } from '../helpers.js';
import { validate } from '../../src/middleware/validate.js';
import { createLogger } from '../../src/utils/logger.js';

test('liveness returns ok with request id and security headers', async () => {
  const s = await startApp();
  try {
    const r = await fetch(`${s.url}/api/v1/health`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { status: 'ok' });
    assert.match(r.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  } finally { await s.close(); }
});

test('readiness: 200 when DB and Redis up, 503 with reasons when either is down', async () => {
  let s = await startApp();
  try {
    const r = await fetch(`${s.url}/api/v1/health/ready`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).status, 'ready');
  } finally { await s.close(); }

  s = await startApp({ pool: fakePool(async () => { throw new Error('ECONNREFUSED 10.0.0.1'); }), redis: fakeRedis(async () => { throw new Error('down'); }) });
  try {
    const r = await fetch(`${s.url}/api/v1/health/ready`);
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.deepEqual(body.checks.database, { status: 'down', reason: 'unreachable' });
    assert.deepEqual(body.checks.redis, { status: 'down', reason: 'unreachable' });
    assert.doesNotMatch(JSON.stringify(body), /10\.0\.0\.1/); // no connection details leaked
  } finally { await s.close(); }

  s = await startApp({ pool: fakePool(async () => { const e = new Error('relation missing'); e.code = '42P01'; throw e; }) });
  try {
    const body = await (await fetch(`${s.url}/api/v1/health/ready`)).json();
    assert.equal(body.checks.database.reason, 'not_migrated');
  } finally { await s.close(); }
});

test('unknown route returns standard 404 error shape', async () => {
  const s = await startApp();
  try {
    const r = await fetch(`${s.url}/api/v1/nope`);
    assert.equal(r.status, 404);
    const body = await r.json();
    assert.equal(ApiError.safeParse(body).success, true);
    assert.equal(body.error.code, 'not_found');
    assert.equal(body.error.request_id, r.headers.get('x-request-id'));
  } finally { await s.close(); }
});

test('rejects non-JSON bodies (415), malformed JSON (400) and oversized bodies (413)', async () => {
  const s = await startApp({ extend: (app) => app.post('/api/v1/echo', (req, res) => res.json(req.body)) });
  try {
    let r = await fetch(`${s.url}/api/v1/echo`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'a=1' });
    assert.equal(r.status, 415);
    r = await fetch(`${s.url}/api/v1/echo`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
    assert.equal(r.status, 415);
    r = await fetch(`${s.url}/api/v1/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.code, 'bad_json');
    r = await fetch(`${s.url}/api/v1/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(200_000) }) });
    assert.equal(r.status, 413);
    r = await fetch(`${s.url}/api/v1/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    assert.deepEqual(await r.json(), { a: 1 });
  } finally { await s.close(); }
});

test('unexpected errors become a generic 500 without internals', async () => {
  const s = await startApp({ extend: (app) => app.get('/api/v1/boom', () => { throw new Error('SELECT secret FROM users'); }) });
  try {
    const r = await fetch(`${s.url}/api/v1/boom`);
    assert.equal(r.status, 500);
    const text = await r.text();
    assert.doesNotMatch(text, /SELECT|secret|stack/);
  } finally { await s.close(); }
});

test('validate middleware returns 422 with field details', async () => {
  const s = await startApp({
    extend: (app) => app.post('/api/v1/v', validate({ body: z.object({ n: z.number().int() }).strict() }), (req, res) => res.json(req.valid.body)),
  });
  try {
    let r = await fetch(`${s.url}/api/v1/v`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"n":"x","extra":1}' });
    assert.equal(r.status, 422);
    const body = await r.json();
    assert.equal(body.error.code, 'validation_failed');
    assert.ok(body.error.details.some((d) => d.path === 'n'));
    r = await fetch(`${s.url}/api/v1/v`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"n":3}' });
    assert.deepEqual(await r.json(), { n: 3 });
  } finally { await s.close(); }
});

test('request id: safe incoming ids are kept, unsafe ones replaced', async () => {
  const s = await startApp();
  try {
    let r = await fetch(`${s.url}/api/v1/health`, { headers: { 'x-request-id': 'abc12345-trace' } });
    assert.equal(r.headers.get('x-request-id'), 'abc12345-trace');
    r = await fetch(`${s.url}/api/v1/health`, { headers: { 'x-request-id': 'bad id\twith tab' } });
    assert.notEqual(r.headers.get('x-request-id'), 'bad id\twith tab');
  } finally { await s.close(); }
});

test('CORS: allowlisted origin gets headers, others do not', async () => {
  const s = await startApp();
  try {
    let r = await fetch(`${s.url}/api/v1/health`, { headers: { origin: 'http://localhost:5173' } });
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    r = await fetch(`${s.url}/api/v1/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    r = await fetch(`${s.url}/api/v1/health`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
  } finally { await s.close(); }
});

test('logger redacts credentials and bodies', () => {
  let out = '';
  const dest = new Writable({ write(chunk, _e, cb) { out += chunk; cb(); } });
  const log = createLogger({ level: 'info', destination: dest });
  log.info({ req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1' } }, password: 'p@ss', body: { phone: '9999912402' } }, 'x');
  assert.doesNotMatch(out, /Bearer abc|sid=1|p@ss|9999912402/);
  assert.match(out, /\[REDACTED\]/);
});

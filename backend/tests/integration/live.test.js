// Live updates: authenticated by the session cookie, origin-checked, scoped to the user's own space, and
// carrying only "topic changed" messages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { bootstrap, newUser } from './setup.js';
import { topicFor } from '../../src/modules/live/live.js';

const API = '/api/v1';
const ORIGIN = 'http://localhost:5173';
let env;
before(async () => { env = await bootstrap(); });
after(async () => { await env?.close(); });

const connect = (cookie, origin = ORIGIN) => io(env.url, {
  path: `${API}/live`, transports: ['websocket'], reconnection: false, timeout: 3000,
  extraHeaders: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
});
const outcome = (s) => new Promise((resolve) => {
  s.on('ready', () => resolve('ready'));
  s.on('connect_error', (e) => resolve(`error:${e.message}`));
});
const nextChange = (s, ms = 3000) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), ms);
  s.once('change', (m) => { clearTimeout(t); resolve(m); });
});

test('topics are derived from the request path', () => {
  assert.equal(topicFor('/api/v1/internal/events'), 'events');
  assert.equal(topicFor('/api/v1/device/connections'), 'websites');
  assert.equal(topicFor('/api/v1/tenants/abc/policies'), 'policies');
  assert.equal(topicFor('/api/v1/auth/login'), null);
});

test('rejects sockets without a session or from a foreign origin', async () => {
  const anon = connect(null);
  assert.match(await outcome(anon), /^error/);
  anon.close();
  const u = await newUser(env.url, 'livebad');
  const evil = connect(u.c.cookie, 'https://evil.example');
  assert.match(await outcome(evil), /^error/);
  evil.close();
});

test('pushes a change only to the owner of the space, then drops the socket after sign-out', async () => {
  const a = await newUser(env.url, 'liveA');
  const b = await newUser(env.url, 'liveB');
  const sa = connect(a.c.cookie);
  const sb = connect(b.c.cookie);
  assert.equal(await outcome(sa), 'ready');
  assert.equal(await outcome(sb), 'ready');
  const gotA = nextChange(sa);
  const gotB = nextChange(sb, 1500);
  assert.equal((await a.c.post(`${API}/tenants/${a.personalTenant.id}/service-tokens`, { name: 'x', source: 'seed_hook' })).status, 201);
  const m = await gotA;
  assert.equal(m.topic, 'service-tokens');
  assert.deepEqual(Object.keys(m).sort(), ['at', 'topic'], 'no data on the socket');
  assert.equal(await gotB, null, 'other users hear nothing');

  const dropped = new Promise((resolve) => sa.on('disconnect', resolve));
  await a.c.post(`${API}/auth/logout`);
  assert.ok(await Promise.race([dropped.then(() => true), new Promise((r) => setTimeout(() => r(false), 3000))]), 'socket closed after logout');
  sb.close();
});

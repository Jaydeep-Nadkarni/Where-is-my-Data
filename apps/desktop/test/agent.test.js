import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNetstat, parseTasklist, scopeOf } from '../agent/parse.js';
import { createMonitor } from '../agent/monitor.js';

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1676
  TCP    192.168.1.5:52144      142.250.183.14:443     ESTABLISHED     4242
  TCP    127.0.0.1:52000        127.0.0.1:4000         ESTABLISHED     900
  TCP    192.168.1.5:52200      192.168.1.1:8080       ESTABLISHED     4242
  TCP    [2001:db8::5]:52300    [2606:4700::1111]:443  ESTABLISHED     77
  TCP    192.168.1.5:52145      52.1.2.3:443           TIME_WAIT       0
`;
const TASKLIST = '"System Idle Process","0","Services","0","8 K"\r\n"chrome.exe","4242","Console","1","200,000 K"\r\n"node.exe","900","Console","1","50,000 K"\r\n';

test('netstat parser keeps established TCP with PIDs, including IPv6', () => {
  const c = parseNetstat(NETSTAT);
  assert.equal(c.length, 4);
  assert.deepEqual(c[0], { protocol: 'tcp', localPort: 52144, remoteIp: '142.250.183.14', remotePort: 443, pid: 4242 });
  assert.equal(c[3].remoteIp, '2606:4700::1111');
});

test('tasklist parser maps PIDs to image names', () => {
  assert.equal(parseTasklist(TASKLIST).get(4242), 'chrome.exe');
});

test('scope classification', () => {
  assert.equal(scopeOf('127.0.0.1'), 'loopback');
  assert.equal(scopeOf('192.168.1.1'), 'private');
  assert.equal(scopeOf('172.20.0.1'), 'private');
  assert.equal(scopeOf('142.250.183.14'), 'public');
});

test('monitor aggregates per process and destination, skips loopback, counts a live connection once', async () => {
  const m = createMonitor({ exec: async (cmd) => (cmd === 'netstat' ? NETSTAT : TASKLIST), reverse: async (ip) => (ip === '142.250.183.14' ? ['BOM12S08-IN-F14.1e100.net'] : []), now: () => new Date('2026-12-20T10:00:00Z') });
  await m.tick(); await m.tick();
  const rows = m.take();
  assert.equal(rows.length, 3);
  const g = rows.find((r) => r.remote_ip === '142.250.183.14');
  assert.deepEqual([g.process, g.remote_host, g.connections, g.scope], ['chrome.exe', 'bom12s08-in-f14.1e100.net', 1, 'public']);
  assert.ok(!rows.some((r) => r.remote_ip === '127.0.0.1'));
  assert.equal(rows.find((r) => r.remote_ip === '2606:4700::1111').process, 'pid 77');
});

import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('renderer tracker list is an exact copy of packages/shared', () => {
  assert.equal(read('../app/trackers.js').split('\n').slice(1).join('\n'), read('../../../packages/shared/src/trackers.js'));
});

test('Electron window keeps its security settings', () => {
  const main = read('../app/main.js');
  for (const s of ['contextIsolation: true', 'nodeIntegration: false', 'sandbox: true', "e.senderFrame.url !== PAGE", "'will-navigate'", "action: 'deny'", 'safeStorage.encryptString']) assert.ok(main.includes(s), s);
  assert.match(read('../app/index.html'), /default-src 'none'; script-src 'self'/);
  assert.ok(!read('../app/preload.cjs').includes('exposeInMainWorld(\'ipcRenderer\''));
});

test('new connections opened while the computer is idle are counted (D62)', async () => {
  let idle = 0; const snaps = [];
  let net = NETSTAT;
  const m = createMonitor({ exec: async (cmd) => (cmd === 'netstat' ? net : TASKLIST), reverse: async () => [], idleSeconds: () => idle, onSnapshot: (s) => snaps.push(s.length), now: () => new Date('2026-12-20T10:00:00Z') });
  await m.tick();
  idle = 600; await m.tick(); // same live connections: not new, not counted
  net = NETSTAT.replace('52144', '52999'); await m.tick(); // a new connection to Google while idle
  const g = m.take().find((r) => r.remote_ip === '142.250.183.14');
  assert.deepEqual([g.connections, g.idle_connections], [2, 1]);
  assert.equal(snaps.length, 3);
});

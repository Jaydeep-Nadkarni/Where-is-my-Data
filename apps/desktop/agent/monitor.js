// Monitoring agent: every few seconds snapshots TCP connections with their owning process, resolves remote
// IPs to hostnames (reverse DNS, cached, best effort) and aggregates rows for upload. Runs unprivileged:
// it cannot see traffic volume or content; ETW/WFP for per-process byte counts needs an elevated service
// (documented as not implemented). Snapshots are point-in-time, so very short connections can be missed.
import { execFile } from 'node:child_process';
import { promises as dns } from 'node:dns';
import { parseNetstat, parseTasklist, scopeOf } from './parse.js';

const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { windowsHide: true, maxBuffer: 8 << 20, timeout: 10_000 }, (e, out) => (e ? rej(e) : res(out))));
export const MAX_ROWS = 5000;

// idleSeconds: seconds since the last keyboard/mouse input (Electron powerMonitor); a NEW connection opened while
// idle for IDLE_AFTER seconds or more is counted in idle_connections (D62, feature 17).
export const IDLE_AFTER = 300;
export function createMonitor({ intervalMs = 5000, exec = run, reverse = (ip) => dns.reverse(ip), now = () => new Date(), idleSeconds = () => 0, onSnapshot = () => {} } = {}) {
  const rows = new Map(); const seen = new Map(); // seen: connection key -> true (count each live connection once)
  const names = new Map(); let timer = null; let dropped = 0; let lastSnapshot = [];

  async function hostFor(ip) {
    if (names.has(ip)) return names.get(ip);
    names.set(ip, null);
    try {
      const [h] = await Promise.race([reverse(ip), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))]);
      names.set(ip, h ? h.toLowerCase() : null);
    } catch { /* no PTR record: stays null */ }
    if (names.size > 20000) names.clear();
    return names.get(ip);
  }

  async function tick() {
    const [ns, tl] = await Promise.all([exec('netstat', ['-ano', '-p', 'TCP']), exec('tasklist', ['/fo', 'csv', '/nh'])]);
    const procs = parseTasklist(tl); const at = now(); const live = new Set();
    let idle = false; try { idle = idleSeconds() >= IDLE_AFTER; } catch { /* unknown: not idle */ }
    const snap = [];
    for (const c of parseNetstat(ns)) {
      const scope = scopeOf(c.remoteIp);
      if (scope === 'loopback' || scope === 'link_local') continue;
      const process = procs.get(c.pid) ?? `pid ${c.pid}`;
      const connKey = `${c.pid}|${c.localPort}|${c.remoteIp}|${c.remotePort}`;
      live.add(connKey);
      const host = await hostFor(c.remoteIp);
      snap.push({ process, remote_ip: c.remoteIp, remote_port: c.remotePort, remote_host: host, scope });
      const day = at.toISOString().slice(0, 10);
      const key = `${day}|${process}|${c.remoteIp}|${c.remotePort}`;
      const r = rows.get(key);
      const isNew = !seen.has(connKey);
      if (r) { r.last_seen = at.toISOString(); r.remote_host ??= host; if (isNew) { r.connections += 1; if (idle) r.idle_connections += 1; } }
      else if (rows.size < MAX_ROWS) rows.set(key, { day, process, remote_ip: c.remoteIp, remote_port: c.remotePort, protocol: 'tcp', remote_host: host, scope, connections: 1, idle_connections: isNew && idle ? 1 : 0, first_seen: at.toISOString(), last_seen: at.toISOString() });
      else dropped += 1;
    }
    seen.clear(); for (const k of live) seen.set(k, true);
    lastSnapshot = snap;
    try { onSnapshot(snap); } catch { /* alerts must never stop monitoring */ }
    return snap;
  }

  return {
    tick,
    start(onError = () => {}) { if (timer) return; const loop = () => tick().catch(onError); loop(); timer = setInterval(loop, intervalMs); },
    stop() { clearInterval(timer); timer = null; seen.clear(); },
    get running() { return Boolean(timer); },
    take(max = 500) { const out = []; for (const [k, v] of rows) { if (out.length >= max) break; out.push(v); rows.delete(k); } return out; },
    restore(list) { for (const r of list) { const k = `${r.day}|${r.process}|${r.remote_ip}|${r.remote_port}`; if (!rows.has(k) && rows.size < MAX_ROWS) rows.set(k, r); } },
    clear() { rows.clear(); },
    get pending() { return rows.size; },
    get dropped() { return dropped; },
    get snapshot() { return lastSnapshot; },
  };
}

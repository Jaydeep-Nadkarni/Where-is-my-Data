// Pure aggregation logic for observed connections (no chrome.* calls, so it is unit-tested in Node).
// Input: hostnames only. Output: rows matching POST /api/v1/device/connections. Bounded in memory.
import { hostOf, registrableDomain } from './domains.js';
import { classifyHost } from './trackers.js';
import { scoreSite } from './safety.js';

export const MAX_KEYS = 5000;
const TYPES = new Set(['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other']);

// Decides which page a request belongs to and returns a minimal observation, or null to ignore it.
// Ignored: requests not tied to a tab, non-web URLs, and calls to our own backend.
export function observe(details, { pageUrlForTab, backendHost }) {
  if (details.tabId === undefined || details.tabId < 0) return null;
  const requestHost = hostOf(details.url);
  if (!requestHost || requestHost === backendHost) return null;
  const pageHost = details.type === 'main_frame' ? requestHost : hostOf(pageUrlForTab(details.tabId) ?? details.initiator ?? '');
  if (!pageHost) return null;
  const insecure = details.type === 'main_frame' && /^http:/i.test(details.url);
  return { pageHost, requestHost, type: TYPES.has(details.type) ? details.type : 'other', at: new Date(details.timeStamp ?? Date.now()), insecure };
}

export function createAggregator() {
  let rows = new Map();
  let dropped = 0;
  return {
    add(o) {
      const day = o.at.toISOString().slice(0, 10);
      const key = `${day}|${o.pageHost}|${o.requestHost}|${o.type}`;
      const iso = o.at.toISOString();
      const r = rows.get(key);
      if (r) { r.count += 1; if (iso > r.last_seen) r.last_seen = iso; if (iso < r.first_seen) r.first_seen = iso; if (o.insecure) r.insecure = true; return; }
      if (rows.size >= MAX_KEYS) { dropped += 1; return; }
      rows.set(key, { day, page_host: o.pageHost, request_host: o.requestHost, request_type: o.type, count: 1, first_seen: iso, last_seen: iso, ...(o.insecure ? { insecure: true } : {}) });
    },
    // Takes up to `max` rows out; the caller puts them back with restore() if the upload fails.
    take(max = 500) { const out = []; for (const [k, v] of rows) { if (out.length >= max) break; out.push(v); rows.delete(k); } return out; },
    restore(list) { for (const r of list) { const k = `${r.day}|${r.page_host}|${r.request_host}|${r.request_type}`; const cur = rows.get(k); if (cur) cur.count += r.count; else if (rows.size < MAX_KEYS) rows.set(k, r); else dropped += 1; } },
    clear() { rows = new Map(); },
    get size() { return rows.size; },
    get dropped() { return dropped; },
    toJSON() { return [...rows.values()]; },
    load(list) { this.restore(list ?? []); },
  };
}

// Per-tab summary for the popup: destinations grouped by registrable domain with party and tracker labels.
export function summariseTab(pageHost, requestHosts) {
  const page = registrableDomain(pageHost);
  const bySite = new Map();
  for (const [host, count] of Object.entries(requestHosts)) {
    const site = registrableDomain(host);
    if (!site) continue;
    const s = bySite.get(site) ?? { site, hosts: [], count: 0, third_party: site !== page, tracker: classifyHost(host) };
    s.hosts.push(host); s.count += count; s.tracker = s.tracker ?? classifyHost(host);
    bySite.set(site, s);
  }
  const list = [...bySite.values()].sort((a, b) => (Boolean(b.tracker) - Boolean(a.tracker)) || (b.third_party - a.third_party) || (b.count - a.count));
  return { page, destinations: list, third_party: list.filter((d) => d.third_party).length, trackers: list.filter((d) => d.tracker).length };
}

// Runs inside the page (via chrome.scripting) to find candidate privacy-policy links. Returns URLs only.
export function findPolicyLinks() {
  const re = /privacy|datenschutz|confidentialit|privacidad|गोपनीयता/i;
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    if (!re.test(a.textContent || '') && !re.test(a.getAttribute('href') || '')) continue;
    try { const u = new URL(a.href, location.href); if (u.protocol === 'https:' || u.protocol === 'http:') out.push(u.origin + u.pathname); } catch {}
    if (out.length >= 5) break;
  }
  return [...new Set(out)];
}

// Safety score for one tab, from its summary plus what the page and form check observed.
export function tabSafety(summary, { insecure = false, formKinds = [], formInsecure = false } = {}) {
  return scoreSite({
    insecure, formInsecure, formKinds,
    thirdParties: summary?.third_party ?? 0,
    trackers: (summary?.destinations ?? []).filter((d) => d.tracker).map((d) => d.tracker),
  });
}

// Form submissions waiting for upload, aggregated per day, page, destination and set of kinds. Kinds only.
export function createFormAggregator(max = 1000) {
  let rows = new Map();
  return {
    add({ day, pageHost, actionHost, kinds, secure, trackers }) {
      const key = `${day}|${pageHost}|${actionHost}|${kinds.join(',')}`;
      const r = rows.get(key);
      const iso = new Date().toISOString();
      if (r) { r.count += 1; r.last_seen = iso; r.trackers_present = [...new Set([...r.trackers_present, ...trackers])].slice(0, 30); if (!secure) r.secure = false; return; }
      if (rows.size >= max) return;
      rows.set(key, { day, page_host: pageHost, action_host: actionHost, kinds, secure, trackers_present: trackers.slice(0, 30), count: 1, first_seen: iso, last_seen: iso });
    },
    take(n = 200) { const out = []; for (const [k, v] of rows) { if (out.length >= n) break; out.push(v); rows.delete(k); } return out; },
    restore(list) { for (const r of list ?? []) rows.set(`${r.day}|${r.page_host}|${r.action_host}|${r.kinds.join(',')}`, r); },
    clear() { rows = new Map(); },
    get size() { return rows.size; },
    toJSON() { return [...rows.values()]; },
  };
}

// Fingerprinting signals waiting for upload (D61), per day, page, technique and calling script host.
export function createFpAggregator(max = 1000) {
  let rows = new Map();
  const key = (r) => `${r.day}|${r.page_host}|${r.technique}|${r.script_host ?? ''}`;
  return {
    add({ day, pageHost, technique, scriptHost }) {
      const iso = new Date().toISOString();
      const r = { day, page_host: pageHost, technique, script_host: scriptHost ?? null, count: 1, first_seen: iso, last_seen: iso };
      const k = key(r); const old = rows.get(k);
      if (old) { old.count += 1; old.last_seen = iso; return; }
      if (rows.size < max) rows.set(k, r);
    },
    take(n = 200) { const out = []; for (const [k, v] of rows) { if (out.length >= n) break; out.push(v); rows.delete(k); } return out; },
    restore(list) { for (const r of list ?? []) rows.set(key(r), r); },
    clear() { rows = new Map(); },
    get size() { return rows.size; },
    toJSON() { return [...rows.values()]; },
  };
}

// Generic upload queue keyed by a row key; merge(old, new) folds repeats (D62: cookies and consent signals).
export function createKeyedQueue(keyOf, merge, max = 2000) {
  let rows = new Map();
  return {
    add(r) { const k = keyOf(r); const old = rows.get(k); if (old) merge(old, r); else if (rows.size < max) rows.set(k, r); },
    take(n = 200) { const out = []; for (const [k, v] of rows) { if (out.length >= n) break; out.push(v); rows.delete(k); } return out; },
    restore(list) { for (const r of list ?? []) rows.set(keyOf(r), r); },
    clear() { rows = new Map(); },
    get size() { return rows.size; },
    toJSON() { return [...rows.values()]; },
  };
}

// D62 feature 9: describe a cookie without its value. Expiry is rounded to whole days; session cookies are null.
export function describeCookie(c, nowSec = Date.now() / 1000) {
  return { name: String(c.name).slice(0, 100), cookie_domain: String(c.domain).replace(/^\./, '').toLowerCase().slice(0, 253),
    days: c.session || !c.expirationDate ? null : Math.max(0, Math.round((c.expirationDate - nowSec) / 86400)),
    secure: Boolean(c.secure), http_only: Boolean(c.httpOnly), same_site: ['no_restriction', 'lax', 'strict'].includes(c.sameSite) ? c.sameSite : 'unspecified' };
}

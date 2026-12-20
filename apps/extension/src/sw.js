// Background service worker. Observes request metadata with the non-blocking webRequest API and keeps only:
// page hostname, destination hostname, request type, counts and timestamps. It never requests headers or
// bodies (no "extraHeaders"/"requestBody"), so cookies, tokens, passwords and form data are never seen.
// HTTPS contents are not visible to this extension, and nothing here claims they are.
// The content script adds one more signal: the KINDS of personal data you submit in forms (never the values).
import { observe, createAggregator, summariseTab, tabSafety, createFormAggregator, createFpAggregator } from './lib/collector.js';
import { hostOf } from './lib/domains.js';
import { DATA_KINDS } from './lib/safety.js';

const FLUSH_ALARM = 'wimd-flush';
const pending = createAggregator();
const forms = createFormAggregator();
const fps = createFpAggregator();
const tabs = new Map(); // tabId -> { pageHost, hosts: { host: count }, insecure, formKinds, formInsecure, warned }
let settings = { paused: false, backendUrl: '', deviceToken: '', deviceName: '', revoked: false, warnings: true };
let ready = (async () => {
  settings = { ...settings, ...(await chrome.storage.local.get(['paused', 'backendUrl', 'deviceToken', 'deviceName', 'revoked', 'deviceId', 'warnings'])) };
  const s = await chrome.storage.session.get(['pending', 'tabs', 'forms', 'fps']);
  pending.load(s.pending);
  forms.restore(s.forms);
  fps.restore(s.fps);
  for (const [id, t] of Object.entries(s.tabs ?? {})) tabs.set(Number(id), t);
})();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
});

let saveTimer = null;
function persistSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    await chrome.storage.session.set({ pending: pending.toJSON(), tabs: Object.fromEntries(tabs), forms: forms.toJSON(), fps: fps.toJSON() });
  }, 2000);
}

function onRequest(details) {
  if (settings.paused) return;
  const backendHost = settings.backendUrl ? hostOf(settings.backendUrl) : null;
  const o = observe(details, { pageUrlForTab: (id) => (tabs.get(id)?.pageHost ? `https://${tabs.get(id).pageHost}/` : null), backendHost });
  if (!o) return;
  if (details.type === 'main_frame') tabs.set(details.tabId, { pageHost: o.pageHost, hosts: {}, insecure: o.insecure, formKinds: [], formInsecure: false, warned: false });
  const t = tabs.get(details.tabId) ?? { pageHost: o.pageHost, hosts: {}, formKinds: [] };
  t.hosts[o.requestHost] = (t.hosts[o.requestHost] ?? 0) + 1;
  tabs.set(details.tabId, t);
  if (settings.deviceToken && !settings.revoked) pending.add(o);
  badgeSoon(details.tabId);
  persistSoon();
}

function safetyOf(tabId) {
  const t = tabs.get(tabId);
  if (!t) return null;
  const summary = summariseTab(t.pageHost, t.hosts);
  return { summary, safety: tabSafety(summary, t) };
}

// Toolbar badge: the tab's score, coloured by level. Throttled per tab.
const badgeTimers = new Map();
function badgeSoon(tabId) {
  if (badgeTimers.has(tabId)) return;
  badgeTimers.set(tabId, setTimeout(() => {
    badgeTimers.delete(tabId);
    const r = safetyOf(tabId);
    if (!r || settings.paused) { chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {}); return; }
    const color = r.safety.level === 'risky' ? '#b91c1c' : r.safety.level === 'caution' ? '#b45309' : '#15803d';
    chrome.action.setBadgeText({ tabId, text: String(r.safety.score) }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  }, 1000));
}

// After a page finishes loading, warn once if it scores as risky (can be turned off in Settings).
function maybeWarn(tabId) {
  const t = tabs.get(tabId);
  const r = safetyOf(tabId);
  if (!t || !r || t.warned || settings.paused || settings.warnings === false || !r.safety.warn) return;
  t.warned = true;
  chrome.tabs.sendMessage(tabId, { cmd: 'warn', score: r.safety.score, reasons: r.safety.deductions.map((d) => d.reason) }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete') setTimeout(() => ready.then(() => maybeWarn(tabId)), 2500);
});

// A form was submitted on a page (from the content script): kinds and destination host only.
function onForm(tabId, msg) {
  const t = tabs.get(tabId);
  if (!t || settings.paused) return;
  const kinds = [...new Set((msg.kinds ?? []).filter((k) => DATA_KINDS.includes(k)))].sort();
  const actionHost = hostOf(`https://${String(msg.actionHost ?? '')}/`) ?? t.pageHost;
  if (!kinds.length) return;
  t.formKinds = [...new Set([...(t.formKinds ?? []), ...kinds])];
  if (msg.secure === false) t.formInsecure = true;
  const summary = summariseTab(t.pageHost, t.hosts);
  const trackers = summary.destinations.filter((d) => d.tracker).map((d) => d.site);
  if (settings.deviceToken && !settings.revoked) forms.add({ day: new Date().toISOString().slice(0, 10), pageHost: t.pageHost, actionHost, kinds, secure: msg.secure !== false, trackers });
  badgeSoon(tabId);
  persistSoon();
  const r = safetyOf(tabId);
  if (r?.safety.warn && settings.warnings !== false) chrome.tabs.sendMessage(tabId, { cmd: 'warn', score: r.safety.score, reasons: r.safety.deductions.map((d) => d.reason) }).catch(() => {});
}

// A page script used a fingerprinting technique (from content-fp.js via content.js). Technique and host only.
const FP_TECHNIQUES = new Set(['canvas', 'webgl', 'audio', 'fonts']);
function onFp(tabId, msg) {
  const t = tabs.get(tabId);
  if (!t || settings.paused || !FP_TECHNIQUES.has(msg.technique)) return;
  const scriptHost = msg.scriptHost ? hostOf(`https://${String(msg.scriptHost)}/`) : null;
  t.fp = [...new Set([...(t.fp ?? []), msg.technique])];
  if (settings.deviceToken && !settings.revoked) fps.add({ day: new Date().toISOString().slice(0, 10), pageHost: t.pageHost, technique: msg.technique, scriptHost });
  persistSoon();
}

async function flushFps() {
  if (!fps.size) return 0;
  const batch = fps.take(200);
  try {
    const res = await post('/api/v1/device/fingerprints', { fingerprints: batch });
    if (!res.ok) { fps.restore(batch); return 0; }
    return batch.length;
  } catch { fps.restore(batch); return 0; }
}

// onResponseStarted = a response came back from that destination (evidence level 1: connection observed).
chrome.webRequest.onResponseStarted.addListener((d) => { ready.then(() => onRequest(d)); }, { urls: ['<all_urls>'] });
chrome.tabs.onRemoved.addListener((id) => { tabs.delete(id); persistSoon(); });

async function post(path, body) {
  return fetch(new URL(path, settings.backendUrl), {
    method: 'POST', credentials: 'omit', cache: 'no-store',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.deviceToken}` },
    body: JSON.stringify(body),
  });
}

async function flushForms() {
  if (!forms.size) return 0;
  const batch = forms.take(200);
  try {
    const res = await post('/api/v1/device/forms', { forms: batch });
    if (!res.ok) { forms.restore(batch); return 0; }
    return batch.length;
  } catch { forms.restore(batch); return 0; }
}

async function flush() {
  await ready;
  if (!settings.deviceToken || settings.revoked || settings.paused) return { sent: 0 };
  const sentForms = await flushForms();
  await flushFps();
  if (!pending.size) { persistSoon(); return { sent: 0, forms: sentForms }; }
  const batch = pending.take(500);
  try {
    const res = await post('/api/v1/device/connections', { connections: batch });
    if (res.status === 401) { await chrome.storage.local.set({ revoked: true }); pending.clear(); forms.clear(); fps.clear(); return { error: 'revoked' }; }
    if (!res.ok) { pending.restore(batch); return { error: `backend answered ${res.status}` }; }
    await chrome.storage.local.set({ lastUpload: new Date().toISOString() });
    return { sent: batch.length, forms: sentForms };
  } catch {
    pending.restore(batch);
    return { error: 'backend unreachable' };
  } finally { persistSoon(); }
}

chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === FLUSH_ALARM) flush(); });

// Messages from our own popup/options pages only (sender.id check), with a fixed set of commands.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof msg?.cmd !== 'string') return false;
  // The only commands a content script (a sender with a tab) may send are 'form' and 'fp'.
  if (sender.tab) {
    if (msg.cmd === 'form' && Number.isInteger(sender.tab.id)) ready.then(() => onForm(sender.tab.id, msg));
    if (msg.cmd === 'fp' && Number.isInteger(sender.tab.id)) ready.then(() => onFp(sender.tab.id, msg));
    return false;
  }
  (async () => {
    await ready;
    if (msg.cmd === 'tabSummary' && Number.isInteger(msg.tabId)) {
      const r = safetyOf(msg.tabId);
      return reply(r ? { ...r.summary, safety: r.safety, form_kinds: tabs.get(msg.tabId).formKinds ?? [], fingerprinting: tabs.get(msg.tabId).fp ?? [] } : null);
    }
    if (msg.cmd === 'status') return reply({ paused: settings.paused, enrolled: Boolean(settings.deviceToken), revoked: settings.revoked, pending: pending.size + forms.size + fps.size, warnings: settings.warnings !== false, dropped: pending.dropped, backendUrl: settings.backendUrl, deviceName: settings.deviceName, lastUpload: (await chrome.storage.local.get('lastUpload')).lastUpload ?? null });
    if (msg.cmd === 'flush') return reply(await flush());
    if (msg.cmd === 'clearLocal') { pending.clear(); forms.clear(); fps.clear(); tabs.clear(); await chrome.storage.session.clear(); return reply({ ok: true }); }
    return reply({ error: 'unknown command' });
  })();
  return true;
});

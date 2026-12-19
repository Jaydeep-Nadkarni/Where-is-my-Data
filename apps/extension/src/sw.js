// Background service worker. Observes request metadata with the non-blocking webRequest API and keeps only:
// page hostname, destination hostname, request type, counts and timestamps. It never requests headers or
// bodies (no "extraHeaders"/"requestBody"), so cookies, tokens, passwords and form data are never seen.
// HTTPS contents are not visible to this extension, and nothing here claims they are.
import { observe, createAggregator, summariseTab } from './lib/collector.js';
import { hostOf } from './lib/domains.js';

const FLUSH_ALARM = 'wimd-flush';
const pending = createAggregator();
const tabs = new Map(); // tabId -> { pageHost, hosts: { host: count } }
let settings = { paused: false, backendUrl: '', deviceToken: '', deviceName: '', revoked: false };
let ready = (async () => {
  settings = { ...settings, ...(await chrome.storage.local.get(['paused', 'backendUrl', 'deviceToken', 'deviceName', 'revoked', 'deviceId'])) };
  const s = await chrome.storage.session.get(['pending', 'tabs']);
  pending.load(s.pending);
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
    await chrome.storage.session.set({ pending: pending.toJSON(), tabs: Object.fromEntries(tabs) });
  }, 2000);
}

function onRequest(details) {
  if (settings.paused) return;
  const backendHost = settings.backendUrl ? hostOf(settings.backendUrl) : null;
  const o = observe(details, { pageUrlForTab: (id) => (tabs.get(id)?.pageHost ? `https://${tabs.get(id).pageHost}/` : null), backendHost });
  if (!o) return;
  if (details.type === 'main_frame') tabs.set(details.tabId, { pageHost: o.pageHost, hosts: {} });
  const t = tabs.get(details.tabId) ?? { pageHost: o.pageHost, hosts: {} };
  t.hosts[o.requestHost] = (t.hosts[o.requestHost] ?? 0) + 1;
  tabs.set(details.tabId, t);
  if (settings.deviceToken && !settings.revoked) pending.add(o);
  persistSoon();
}

// onResponseStarted = a response came back from that destination (evidence level 1: connection observed).
chrome.webRequest.onResponseStarted.addListener((d) => { ready.then(() => onRequest(d)); }, { urls: ['<all_urls>'] });
chrome.tabs.onRemoved.addListener((id) => { tabs.delete(id); persistSoon(); });

async function flush() {
  await ready;
  if (!settings.deviceToken || settings.revoked || settings.paused || !pending.size) return { sent: 0 };
  const batch = pending.take(500);
  try {
    const res = await fetch(new URL('/api/v1/device/connections', settings.backendUrl), {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.deviceToken}` },
      body: JSON.stringify({ connections: batch }),
    });
    if (res.status === 401) { await chrome.storage.local.set({ revoked: true }); pending.clear(); return { error: 'revoked' }; }
    if (!res.ok) { pending.restore(batch); return { error: `backend answered ${res.status}` }; }
    await chrome.storage.local.set({ lastUpload: new Date().toISOString() });
    return { sent: batch.length };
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
  (async () => {
    await ready;
    if (msg.cmd === 'tabSummary' && Number.isInteger(msg.tabId)) {
      const t = tabs.get(msg.tabId);
      return reply(t ? summariseTab(t.pageHost, t.hosts) : null);
    }
    if (msg.cmd === 'status') return reply({ paused: settings.paused, enrolled: Boolean(settings.deviceToken), revoked: settings.revoked, pending: pending.size, dropped: pending.dropped, backendUrl: settings.backendUrl, deviceName: settings.deviceName, lastUpload: (await chrome.storage.local.get('lastUpload')).lastUpload ?? null });
    if (msg.cmd === 'flush') return reply(await flush());
    if (msg.cmd === 'clearLocal') { pending.clear(); tabs.clear(); await chrome.storage.session.clear(); return reply({ ok: true }); }
    return reply({ error: 'unknown command' });
  })();
  return true;
});

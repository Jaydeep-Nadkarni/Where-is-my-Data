// Electron main process. Security: context isolation, sandboxed renderer without Node, a strict CSP, local
// pages only (navigation and new windows are refused), and a small IPC surface whose handlers check the
// sender and validate every argument. The device token is encrypted with the OS keystore (safeStorage).
import { app, BrowserWindow, ipcMain, Notification, powerMonitor, safeStorage, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createMonitor } from '../agent/monitor.js';
import { classifyHost } from './trackers.js';

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = pathToFileURL(join(here, 'index.html')).href;
const settingsPath = () => join(app.getPath('userData'), 'settings.json');
let settings = { backendUrl: '', deviceName: '', paused: false, revoked: false, token: null, lastUpload: null, lastError: null, alerts: true };
// D62 feature 15: a desktop notification the first time a program connects to a tracking company. The list of
// (program, company) pairs already seen is kept locally (known.json), so each pair alerts once.
const knownPath = () => join(app.getPath('userData'), 'known.json');
let known = null;
const recentAlerts = [];
function onSnapshot(snap) {
  if (!settings.alerts) return;
  if (!known) { try { known = new Set(JSON.parse(readFileSync(knownPath(), 'utf8'))); } catch { known = new Set(); } }
  let changed = false;
  for (const c of snap) {
    const t = c.remote_host ? classifyHost(c.remote_host) : null;
    if (!t) continue;
    const key = `${c.process}|${t.entity}`;
    if (known.has(key)) continue;
    known.add(key); changed = true;
    const alert = { at: new Date().toISOString(), process: c.process, entity: t.entity, category: t.category, host: c.remote_host };
    recentAlerts.unshift(alert); recentAlerts.length = Math.min(recentAlerts.length, 20);
    if (Notification.isSupported()) new Notification({ title: `${c.process} contacted ${t.entity}`, body: `First time this program connected to a ${t.category.replace('_', ' ')} company (${c.remote_host}).`, silent: true }).show();
  }
  if (changed) { if (known.size > 5000) known = new Set([...known].slice(-4000)); writeFileSync(knownPath(), JSON.stringify([...known]), { mode: 0o600 }); }
}
const monitor = createMonitor({ idleSeconds: () => powerMonitor.getSystemIdleTime(), onSnapshot });
let win = null;

function load() { try { settings = { ...settings, ...JSON.parse(readFileSync(settingsPath(), 'utf8')) }; } catch { /* first run */ } }
function save() { writeFileSync(settingsPath(), JSON.stringify(settings), { mode: 0o600 }); }
const token = () => (settings.token && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(settings.token, 'base64')) : null);

function applyMonitoring() {
  const on = Boolean(settings.token) && !settings.paused && !settings.revoked;
  if (on && !monitor.running) monitor.start((e) => { settings.lastError = `agent: ${e.message}`; });
  if (!on && monitor.running) { monitor.stop(); if (settings.paused) monitor.clear(); }
}

async function upload() {
  const t = token();
  if (!t || settings.paused || settings.revoked || !monitor.pending) return { sent: 0 };
  const batch = monitor.take(500);
  try {
    const res = await fetch(new URL('/api/v1/device/network', settings.backendUrl), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ connections: batch }) });
    if (res.status === 401) { settings.revoked = true; monitor.clear(); applyMonitoring(); save(); return { error: 'This device was revoked in the dashboard' }; }
    if (!res.ok) { monitor.restore(batch); settings.lastError = `backend answered ${res.status}`; return { error: settings.lastError }; }
    settings.lastUpload = new Date().toISOString(); settings.lastError = null; save();
    return { sent: batch.length };
  } catch { monitor.restore(batch); settings.lastError = 'backend unreachable'; return { error: settings.lastError }; }
}

const status = () => ({ linked: Boolean(settings.token), backendUrl: settings.backendUrl, deviceName: settings.deviceName, paused: settings.paused, revoked: settings.revoked,
  monitoring: monitor.running, pending: monitor.pending, alerts: settings.alerts, idleSeconds: powerMonitor.getSystemIdleTime(), lastUpload: settings.lastUpload, lastError: settings.lastError, encryption: safeStorage.isEncryptionAvailable() });

// Every handler: only our own page may call, arguments are type-checked.
function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!e.senderFrame || e.senderFrame.url !== PAGE) throw new Error('forbidden sender');
    return fn(...args);
  });
}
handle('wimd:status', () => status());
handle('wimd:snapshot', () => monitor.snapshot.slice(0, 300));
handle('wimd:syncNow', () => upload());
handle('wimd:alerts', () => recentAlerts.slice());
handle('wimd:setAlerts', (on) => { if (typeof on !== 'boolean') throw new Error('bad argument'); settings.alerts = on; save(); return status(); });
handle('wimd:setPaused', (p) => { if (typeof p !== 'boolean') throw new Error('bad argument'); settings.paused = p; save(); applyMonitoring(); return status(); });
handle('wimd:unlink', () => { settings = { ...settings, token: null, revoked: false, deviceName: '', lastUpload: null }; monitor.clear(); save(); applyMonitoring(); return status(); });
handle('wimd:link', async (input) => {
  const { backendUrl, code, name } = input ?? {};
  if (![backendUrl, code, name].every((v) => typeof v === 'string' && v.length > 0 && v.length < 300)) throw new Error('bad argument');
  const base = new URL(backendUrl);
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('Backend address must be http(s)');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS encryption is unavailable; refusing to store the device token in plain text');
  const res = await fetch(new URL('/api/v1/devices/enrol', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.trim(), name: name.trim(), kind: 'desktop' }) });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 201) throw new Error(body?.error?.message ?? `Linking failed (${res.status})`);
  settings = { ...settings, backendUrl: base.origin, deviceName: body.device.name, token: safeStorage.encryptString(body.device_token).toString('base64'), revoked: false };
  save(); applyMonitoring();
  return status();
});

app.whenReady().then(() => {
  load();
  if (process.platform === 'win32') app.setAppUserModelId('app.wimd.desktop');
  win = new BrowserWindow({ width: 1100, height: 760, title: 'Where is my Data?', backgroundColor: '#0a0d18', minWidth: 820, minHeight: 600,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  win.loadURL(PAGE);
  applyMonitoring();
  setInterval(upload, 60_000);
});
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', (ev) => ev.preventDefault()));
app.on('window-all-closed', () => { monitor.stop(); app.quit(); });

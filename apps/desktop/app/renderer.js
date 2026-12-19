import { classifyHost } from './trackers.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };

async function refresh() {
  const s = await window.wimd.status();
  $('link').hidden = s.linked; $('unlink').hidden = !s.linked;
  $('pause').textContent = s.paused ? 'Resume monitoring' : 'Pause monitoring'; $('pause').hidden = !s.linked;
  $('sync').hidden = !s.linked;
  $('state').textContent = !s.linked ? 'Not linked. Nothing is being monitored.' : s.revoked ? 'This computer was revoked in the dashboard. Monitoring stopped.'
    : `${s.paused ? 'Paused' : 'Monitoring'} · linked as "${s.deviceName}" to ${s.backendUrl} · ${s.pending} rows waiting${s.lastUpload ? ' · last sync ' + new Date(s.lastUpload).toLocaleTimeString() : ''}${s.lastError ? ' · ' + s.lastError : ''}`;
  const snap = s.monitoring ? await window.wimd.snapshot() : [];
  const byProc = new Map();
  for (const c of snap) { const p = byProc.get(c.process) ?? []; p.push(c); byProc.set(c.process, p); }
  const trackers = snap.filter((c) => c.remote_host && classifyHost(c.remote_host));
  $('n-conn').textContent = snap.length; $('n-proc').textContent = byProc.size; $('n-track').textContent = trackers.length;
  $('rows').replaceChildren(...(snap.length ? [...byProc].sort((a, b) => b[1].length - a[1].length).map(([proc, list]) => el('tr', {},
    el('td', { style: 'padding:6px 0;vertical-align:top;width:30%' }, el('b', { textContent: proc }), el('div', { className: 'muted small', textContent: `${list.length} connection(s)` })),
    el('td', { style: 'padding:6px 0' }, ...list.slice(0, 8).map((c) => { const t = c.remote_host && classifyHost(c.remote_host); return el('div', { className: 'small' },
      `${c.remote_host ?? c.remote_ip}:${c.remote_port} `, ...(c.scope === 'private' ? [el('span', { className: 'badge', textContent: 'local network' })] : []),
      ...(t ? [el('span', { className: 'badge tracker', textContent: `${t.category.replace('_', ' ')} · ${t.entity}` })] : [])); })),
  )) : [el('tr', {}, el('td', { className: 'muted', textContent: s.monitoring ? 'No outside connections right now.' : 'Monitoring is off.' }))]));
}

$('link').addEventListener('submit', async (e) => {
  e.preventDefault(); $('link-result').textContent = 'Linking…';
  try { await window.wimd.link($('url').value, $('code').value, $('name').value); $('code').value = ''; $('link-result').textContent = ''; }
  catch (err) { $('link-result').textContent = String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  refresh();
});
$('pause').addEventListener('click', async () => { const s = await window.wimd.status(); await window.wimd.setPaused(!s.paused); refresh(); });
$('sync').addEventListener('click', async () => { const r = await window.wimd.syncNow(); $('state').textContent = r.error ?? `Sent ${r.sent} rows`; setTimeout(refresh, 1500); });
$('unlink').addEventListener('click', async () => { await window.wimd.unlink(); refresh(); });
refresh(); setInterval(refresh, 5000);

import { classifyHost } from './trackers.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };

async function refresh() {
  const s = await window.wimd.status();
  $('link').hidden = s.linked; $('unlink').hidden = !s.linked;
  $('pause').textContent = s.paused ? 'Resume monitoring' : 'Pause monitoring'; $('pause').hidden = !s.linked;
  $('sync').hidden = !s.linked;
  const pill = $('pill'); pill.className = `pill ${!s.linked || s.revoked ? 'off' : s.paused ? 'paused' : 'on'}`;
  $('pilltext').textContent = !s.linked ? 'Not linked' : s.revoked ? 'Revoked' : s.paused ? 'Paused' : 'Monitoring';
  $('state').textContent = !s.linked ? 'Not linked. Nothing is being monitored.' : s.revoked ? 'This computer was revoked in the dashboard. Monitoring stopped.'
    : `Linked as "${s.deviceName}" to ${s.backendUrl} · ${s.pending} rows waiting${s.lastUpload ? ' · last sync ' + new Date(s.lastUpload).toLocaleTimeString() : ''}${s.lastError ? ' · ' + s.lastError : ''}`;
  $('alerts-on').checked = s.alerts !== false;
  $('idle').textContent = s.idleSeconds >= 300 ? `away ${Math.round(s.idleSeconds / 60)} min` : 'active';
  const alerts = await window.wimd.alerts();
  $('alerts').replaceChildren(...(alerts.length ? alerts.map((a) => el('div', { className: 'alert' }, el('span', { className: 'badge tracker', textContent: a.category.replace('_', ' ') }),
    el('span', {}, el('b', { textContent: a.process }), ` contacted `, el('b', { textContent: a.entity }), ` for the first time (${a.host})`), el('span', { className: 'when', textContent: new Date(a.at).toLocaleTimeString() })))
    : [el('div', { className: 'empty', textContent: 'No new tracking companies contacted since the app started.' })]));
  const snap = s.monitoring ? await window.wimd.snapshot() : [];
  const byProc = new Map();
  for (const c of snap) { const p = byProc.get(c.process) ?? []; p.push(c); byProc.set(c.process, p); }
  const trackers = snap.filter((c) => c.remote_host && classifyHost(c.remote_host));
  $('n-conn').textContent = snap.length; $('n-proc').textContent = byProc.size; $('n-track').textContent = trackers.length;
  $('rows').replaceChildren(...(snap.length ? [...byProc].sort((a, b) => b[1].length - a[1].length).map(([proc, list]) => {
    const hits = list.filter((c) => c.remote_host && classifyHost(c.remote_host)).length;
    return el('div', { className: 'proc' },
      el('div', { className: 'pname' }, el('span', { className: `avatar${hits ? ' warn' : ''}`, textContent: proc.slice(0, 1) }),
        el('div', { className: 'pinfo' }, el('b', { textContent: proc, title: proc }), el('span', { className: 'muted small', textContent: `${list.length} connection${list.length === 1 ? '' : 's'}${hits ? ` · ${hits} to trackers` : ''}` }))),
      el('div', { className: 'conns' }, ...list.slice(0, 8).map((c) => {
        const t = c.remote_host && classifyHost(c.remote_host);
        return el('span', { className: `conn${t ? ' trk' : ''}` }, el('span', { textContent: c.remote_host ?? c.remote_ip }), el('code', { textContent: `:${c.remote_port}` }),
          ...(c.scope === 'private' ? [el('span', { className: 'badge', textContent: 'local network' })] : []),
          ...(t ? [el('span', { className: 'badge tracker', textContent: `${t.category.replace('_', ' ')} · ${t.entity}` })] : []));
      }), ...(list.length > 8 ? [el('span', { className: 'more', textContent: `+${list.length - 8} more` })] : [])));
  }) : [el('div', { className: 'empty', textContent: s.monitoring ? 'No outside connections right now.' : s.linked ? 'Monitoring is paused.' : 'Link this computer to start monitoring.' })]));
}

$('link').addEventListener('submit', async (e) => {
  e.preventDefault(); $('link-result').textContent = 'Linking…';
  try { await window.wimd.link($('url').value, $('code').value, $('name').value); $('code').value = ''; $('link-result').textContent = ''; }
  catch (err) { $('link-result').textContent = String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  refresh();
});
$('alerts-on').addEventListener('change', async (e) => { await window.wimd.setAlerts(e.target.checked); refresh(); });
$('pause').addEventListener('click', async () => { const s = await window.wimd.status(); await window.wimd.setPaused(!s.paused); refresh(); });
$('sync').addEventListener('click', async () => { const r = await window.wimd.syncNow(); $('state').textContent = r.error ?? `Sent ${r.sent} rows`; setTimeout(refresh, 1500); });
$('unlink').addEventListener('click', async () => { await window.wimd.unlink(); refresh(); });
refresh(); setInterval(refresh, 5000);

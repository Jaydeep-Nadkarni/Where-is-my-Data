const $ = (id) => document.getElementById(id);

async function render() {
  const s = await chrome.storage.local.get(['deviceToken', 'deviceName', 'backendUrl', 'revoked', 'warnings']);
  $('warnings').checked = s.warnings !== false;
  $('linked').hidden = !s.deviceToken; $('enrol').hidden = Boolean(s.deviceToken);
  $('dev-name').textContent = s.deviceName ?? ''; $('dev-url').textContent = s.backendUrl ?? ''; $('dev-revoked').hidden = !s.revoked;
}

$('enrol').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('enrol-result').textContent = 'Linking...';
  let base;
  try { base = new URL($('url').value.trim()); if (!['http:', 'https:'].includes(base.protocol)) throw new Error(); } catch { $('enrol-result').textContent = 'Enter a valid http(s) address.'; return; }
  try {
    const res = await fetch(new URL('/api/v1/devices/enrol', base), {
      method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: $('code').value.trim(), name: $('name').value.trim(), kind: 'extension' }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 201) { $('enrol-result').textContent = body?.error?.message ?? `Failed (${res.status})`; return; }
    await chrome.storage.local.set({ backendUrl: base.origin, deviceToken: body.device_token, deviceId: body.device.id, deviceName: body.device.name, revoked: false });
    $('code').value = '';
    $('enrol-result').textContent = '';
    $('warnings').addEventListener('change', (e) => chrome.storage.local.set({ warnings: e.target.checked }));
render();
  } catch { $('enrol-result').textContent = 'Could not reach the backend.'; }
});

$('unlink').addEventListener('click', async () => {
  await chrome.storage.local.remove(['deviceToken', 'deviceId', 'deviceName', 'revoked', 'lastUpload']);
  $('warnings').addEventListener('change', (e) => chrome.storage.local.set({ warnings: e.target.checked }));
render();
});
$('sync-now').addEventListener('click', async () => {
  const r = await chrome.runtime.sendMessage({ cmd: 'flush' });
  $('sync-result').textContent = r?.error ? r.error : `sent ${r?.sent ?? 0} connection rows and ${r?.forms ?? 0} form records`;
  $('warnings').addEventListener('change', (e) => chrome.storage.local.set({ warnings: e.target.checked }));
render();
});
$('clear').addEventListener('click', async () => { await chrome.runtime.sendMessage({ cmd: 'clearLocal' }); $('clear-result').textContent = 'Cleared.'; });
$('warnings').addEventListener('change', (e) => chrome.storage.local.set({ warnings: e.target.checked }));
render();

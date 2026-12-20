import { REGISTRY_VERSION } from './lib/trackers.js';
import { findPolicyLinks, tabSafety } from './lib/collector.js';
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, attrs); e.append(...kids); return e; };
$('reg').textContent = `registry ${REGISTRY_VERSION}`;

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

async function render() {
  const st = await send({ cmd: 'status' });
  $('pause').textContent = st.paused ? 'Resume monitoring' : 'Pause monitoring';
  $('sync').textContent = st.revoked ? 'This device was revoked in the dashboard.' : st.enrolled ? `Linked as "${st.deviceName}" · ${st.pending} rows waiting${st.lastUpload ? ' · last sync ' + new Date(st.lastUpload).toLocaleTimeString() : ''}` : 'Not linked to a dashboard (data stays in this browser).';
  if (st.paused) { $('list').replaceChildren(el('li', { className: 'muted', textContent: 'Monitoring is paused. Nothing is being recorded.' })); return; }
  const s = tab?.id !== undefined ? await send({ cmd: 'tabSummary', tabId: tab.id }) : null;
  if (!s) return;
  $('site').textContent = s.page ?? '-';
  // Older service workers do not send a score: compute it here from the same summary.
  const safety = s.safety ?? tabSafety(s);
  const L = { good: ['Looks fine', 'No serious risks seen.'], caution: ['Be careful', 'Some tracking or risk was seen.'], risky: ['Risky', 'Think twice before entering personal details.'] }[safety.level];
  $('score').textContent = safety.score;
  $('ring').className = `ring ${safety.level}`;
  $('ring').style.setProperty('--p', safety.score);
  $('level').textContent = L[0]; $('level').className = `level ${safety.level}`;
  $('levelHint').textContent = L[1];
  $('warn').hidden = !safety.warn;
  $('reasons').replaceChildren(...(safety.deductions.length ? safety.deductions.map((d) => el('li', {}, el('span', { className: 'pts', textContent: `-${d.points}` }), ' ', d.reason)) : [el('li', { className: 'muted', textContent: 'No risks observed on this page.' })]));
  $('kinds').textContent = s.form_kinds?.length ? `You entered here: ${s.form_kinds.join(', ')} (kinds only, values are never stored).` : '';
  $('consent').textContent = s.banner && s.trackers_before_consent?.length ? `Loaded ${s.trackers_before_consent.length} tracker${s.trackers_before_consent.length > 1 ? 's' : ''} before you answered the cookie banner (${s.trackers_before_consent.slice(0, 3).join(', ')}). Inferred.` : '';
  $('fp').textContent = s.fingerprinting?.length ? `Possible fingerprinting on this page: ${s.fingerprinting.join(', ')} (inferred from the browser features its scripts used).` : '';
  $('n-dest').textContent = s.destinations.length; $('n-third').textContent = s.third_party; $('n-track').textContent = s.trackers;
  $('list').replaceChildren(...s.destinations.slice(0, 40).map((d) => el('li', {},
    el('div', { className: 'row' }, el('span', { textContent: d.site }), el('span', { className: 'muted small', textContent: `${d.count} req` })),
    el('div', {}, ...(d.tracker ? [el('span', { className: 'badge tracker', textContent: `${d.tracker.category.replace('_', ' ')} · ${d.tracker.entity}` }), ' '] : []),
      el('span', { className: d.third_party ? 'badge third' : 'badge', textContent: d.third_party ? 'third-party' : 'first-party' })),
  )));
}

$('pause').addEventListener('click', async () => {
  const { paused } = await chrome.storage.local.get('paused');
  await chrome.storage.local.set({ paused: !paused });
  render();
});

$('find-policy').addEventListener('click', async () => {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: findPolicyLinks });
    const links = (r?.result ?? []).filter((u) => /^https?:\/\//.test(u));
    $('policy').replaceChildren(links.length
      ? el('ul', {}, ...links.map((u) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', textContent: u }))))
      : el('div', { className: 'muted', textContent: 'No privacy policy link found on this page.' }),
      el('div', { className: 'muted small', textContent: 'Link found on the page; policy analysis comes in a later phase.' }));
  } catch { $('policy').replaceChildren(el('div', { className: 'muted', textContent: 'This page cannot be inspected (browser pages and the web store are off limits).' })); }
});

render();

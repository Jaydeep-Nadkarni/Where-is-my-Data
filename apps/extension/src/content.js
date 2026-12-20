// Content script (classic script; content-forms.js is loaded first and provides kindsInForm()).
// 1. Form check: when you submit a form, it notes which KINDS of personal data you filled in
//    (email, phone, name, ...) and the host the form is sent to. Values are never read into storage or sent:
//    the only thing taken from a field is whether it is empty.
// 2. Warning: shows a dismissible banner when the service worker says this site scores as risky.
/* global kindsInForm */
(() => {
  if (window.top !== window) return; // top frame only
  const seen = new WeakMap(); // form -> last report time, so one submit is not counted twice

  const labelOf = (el) => (el.labels?.[0]?.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 80);
  const describe = (el) => ({
    type: el.type || el.tagName.toLowerCase(), autocomplete: el.getAttribute('autocomplete') || '',
    name: el.name || '', id: el.id || '', placeholder: el.getAttribute('placeholder') || '', label: labelOf(el),
    filled: typeof el.value === 'string' && el.value.length > 0, // boolean only; the value is not kept
  });

  function report(form) {
    const now = Date.now();
    if (now - (seen.get(form) ?? 0) < 2000) return;
    seen.set(form, now);
    const fields = [...form.querySelectorAll('input, textarea, select')].map(describe);
    const kinds = kindsInForm(fields);
    if (!kinds.length) return;
    let actionHost = location.hostname;
    try { actionHost = new URL(form.getAttribute('action') || location.href, location.href).hostname; } catch { /* keep page host */ }
    chrome.runtime.sendMessage({ cmd: 'form', kinds, actionHost, secure: location.protocol === 'https:' }).catch(() => {});
  }

  document.addEventListener('submit', (e) => { if (e.target instanceof HTMLFormElement) report(e.target); }, true);
  // Many sites send forms with script instead of a real submit: also catch clicks on a form's submit button.
  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('button, input[type=submit]') : null;
    const form = b?.form ?? b?.closest('form');
    if (form && (b.type === 'submit' || b.tagName === 'BUTTON')) report(form);
  }, true);

  // Fingerprinting signals from content-fp.js (page world). Only a technique name and a host pass through;
  // anything else is ignored. The page could fake these messages, so they are labelled inferred.
  const FP = new Set(['canvas', 'webgl', 'audio', 'fonts']);
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.__wimd_fp_v1 !== true || !FP.has(d.technique)) return;
    const host = typeof d.script_host === 'string' && /^[a-z0-9.-]{1,253}$/.test(d.script_host) ? d.script_host : null;
    chrome.runtime.sendMessage({ cmd: 'fp', technique: d.technique, scriptHost: host }).catch(() => {});
  });

  // Consent check (D62): is a cookie banner visible, and when did you first click or type? Sends a yes/no and a
  // delay in ms; no page text, no element contents.
  const started = performance.now();
  const BANNER = /\b(cookie|cookies|consent|gdpr|privacy choices)\b/i;
  const ACCEPT = /^(accept|accept all|allow all|i agree|agree|got it|ok|allow|accept cookies)$/i;
  const bannerVisible = () => [...document.querySelectorAll('button, a, [role=button]')].some((b) => {
    if (!ACCEPT.test((b.textContent || '').trim().slice(0, 40))) return false;
    const r = b.getBoundingClientRect(); if (!r.width || !r.height) return false;
    let p = b; for (let i = 0; i < 6 && p; i += 1, p = p.parentElement) if (BANNER.test((p.textContent || '').slice(0, 2000))) return true;
    return false;
  });
  let consentSent = false; let sawBanner = false;
  setTimeout(() => { try { sawBanner = bannerVisible(); } catch { /* ignore */ } }, 1500);
  const sendConsent = (interacted) => {
    if (consentSent) return; consentSent = true;
    try { sawBanner = sawBanner || bannerVisible(); } catch { /* ignore */ }
    chrome.runtime.sendMessage({ cmd: 'consent', banner: sawBanner, interacted, msSince: 0, at: Math.round(performance.now() - started) }).catch(() => {});
  };
  addEventListener('pointerdown', () => sendConsent(true), { capture: true, once: true });
  addEventListener('keydown', () => sendConsent(true), { capture: true, once: true });
  setTimeout(() => sendConsent(false), 20_000);

  let banner = null;
  function showWarning({ score, reasons }) {
    if (banner) return;
    banner = document.createElement('div');
    const root = banner.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `.b{position:fixed;z-index:2147483647;top:12px;right:12px;max-width:380px;background:#18181b;color:#fafafa;border:1px solid #b91c1c;border-radius:10px;padding:12px 14px;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.4)}
      .t{display:flex;align-items:center;gap:8px;font-weight:600;color:#fca5a5}.s{margin-left:auto;background:#7f1d1d;border-radius:6px;padding:1px 7px;color:#fff}
      ul{margin:8px 0 6px;padding-left:18px;color:#d4d4d8}li{margin:3px 0}.n{color:#a1a1aa;font-size:11px}button{margin-top:6px;background:#27272a;color:#fafafa;border:1px solid #3f3f46;border-radius:6px;padding:4px 10px;cursor:pointer}`;
    const box = document.createElement('div'); box.className = 'b'; box.setAttribute('role', 'alert');
    const title = document.createElement('div'); title.className = 't';
    title.append('Where is my Data?: this site looks unsafe for your data');
    const s = document.createElement('span'); s.className = 's'; s.textContent = `${score}/100`; title.append(s);
    const ul = document.createElement('ul');
    for (const r of reasons) { const li = document.createElement('li'); li.textContent = r; ul.append(li); }
    const note = document.createElement('div'); note.className = 'n';
    note.textContent = 'Based on connections your browser observed here. Think twice before entering personal details.';
    const close = document.createElement('button'); close.textContent = 'Dismiss';
    close.addEventListener('click', () => { banner.remove(); });
    box.append(title, ul, note, close);
    root.append(style, box);
    (document.body || document.documentElement).append(banner);
  }

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id !== chrome.runtime.id || msg?.cmd !== 'warn') return;
    if (Number.isInteger(msg.score) && Array.isArray(msg.reasons)) showWarning({ score: msg.score, reasons: msg.reasons.slice(0, 4).map(String) });
  });
})();

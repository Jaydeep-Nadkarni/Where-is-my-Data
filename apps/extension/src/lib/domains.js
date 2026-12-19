// GENERATED from packages/shared/src/domains.js by scripts/sync-shared.js. Do not edit here.
// Hostname helpers with no dependencies, so the same file runs in Node and in the extension service worker.
// registrableDomain is an approximation of eTLD+1: it knows common multi-part suffixes but is not the full
// Public Suffix List, so a few hosts may be grouped slightly wrong. This is documented as a limitation.
const MULTI_PART = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in', 'nic.in', 'com.au', 'net.au', 'org.au',
  'co.jp', 'co.kr', 'com.br', 'com.cn', 'com.sg', 'com.my', 'co.nz', 'co.za', 'com.mx', 'com.tr', 'github.io', 'blogspot.com',
  'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'cloudfront.net', 'appspot.com', 'azurewebsites.net',
]);

export function normaliseHost(host) {
  if (typeof host !== 'string') return null;
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (!h || h.length > 253 || !/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/.test(h)) return null;
  return h;
}

const isIp = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith('[');

export function registrableDomain(host) {
  const h = normaliseHost(host);
  if (!h) return null;
  if (isIp(h) || !h.includes('.')) return h;
  const parts = h.split('.');
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join('.');
  return lastTwo;
}

export const isThirdParty = (pageHost, requestHost) => {
  const a = registrableDomain(pageHost); const b = registrableDomain(requestHost);
  return Boolean(a && b && a !== b);
};

// Hostname of a URL, or null. Only the hostname is ever kept: no path, query or fragment.
export function hostOf(url) {
  try { const u = new URL(url); return ['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol) ? normaliseHost(u.hostname) : null; } catch { return null; }
}

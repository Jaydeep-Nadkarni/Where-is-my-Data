// Thin client for the backend. The session lives in an HttpOnly cookie; the CSRF token is kept in memory only.
let csrf = null;

export class ApiError extends Error {
  constructor(status, body) { super(body?.error?.message ?? `HTTP ${status}`); this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; }
}

async function call(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  const res = await fetch(`/api/v1${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (json?.csrf_token) csrf = json.csrf_token;
  if (!res.ok) throw new ApiError(res.status, json);
  return json;
}

export const api = {
  get: (p) => call('GET', p),
  post: (p, b = {}) => call('POST', p, b),
  put: (p, b) => call('PUT', p, b),
  del: (p) => call('DELETE', p),
  // Plain-text GET (the Pwned Passwords range response).
  text: async (p) => { const res = await fetch(`/api/v1${p}`, { credentials: 'same-origin' }); if (!res.ok) throw new ApiError(res.status, null); return res.text(); },
  clearCsrf: () => { csrf = null; },
};

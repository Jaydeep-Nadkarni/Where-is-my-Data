// Minimal allowlist CORS. Origins not in the list get no CORS headers (the browser then blocks the read).
// Credentials are allowed only for allowlisted origins; '*' is never used.
export function cors(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowed.has(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token, X-Request-Id',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      });
    }
    if (req.method === 'OPTIONS') return res.status(origin && allowed.has(origin) ? 204 : 403).end();
    next();
  };
}

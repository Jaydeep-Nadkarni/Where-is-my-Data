import { parseCookies, safeEqual } from '../../utils/tokens.js';
import { unauthorized, forbidden } from '../../utils/errors.js';

export const SESSION_COOKIE = 'wimd_session';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Attaches req.auth = { sessionId, csrfToken, user } when a valid session cookie is present.
export function loadSession(authService) {
  return async (req, _res, next) => {
    try {
      const token = parseCookies(req.get('cookie'))[SESSION_COOKIE];
      req.auth = token ? await authService.resolveSession(token) : null;
      next();
    } catch (err) { next(err); }
  };
}

export function requireAuth() {
  return (req, _res, next) => (req.auth ? next() : next(unauthorized()));
}

// Synchroniser-token CSRF check for cookie-authenticated, state-changing requests.
// Defence in depth with SameSite=Strict cookies, the JSON-only body rule and the Origin check below.
export function requireCsrf() {
  return (req, _res, next) => {
    if (!UNSAFE.has(req.method) || !req.auth) return next();
    if (!safeEqual(req.get('x-csrf-token') ?? '', req.auth.csrfToken)) return next(forbidden('Missing or invalid CSRF token'));
    next();
  };
}

// Rejects state-changing browser requests from origins that are not allowlisted.
export function checkOrigin(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (UNSAFE.has(req.method) && origin && !allowed.has(origin)) return next(forbidden('Origin not allowed'));
    next();
  };
}

export function sessionCookie(token, { secure, maxAgeMs }) {
  return [
    `${SESSION_COOKIE}=${token}`, 'Path=/api', 'HttpOnly', 'SameSite=Strict',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`, ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export const clearSessionCookie = (secure) => sessionCookie('', { secure, maxAgeMs: 0 });

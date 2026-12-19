import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth, sessionCookie, clearSessionCookie } from './auth.middleware.js';
import { SESSION_ABSOLUTE_MS } from './auth.service.js';

const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const Password = z.string().min(12, 'at least 12 characters').max(128);

const RegisterBody = z.object({
  email: Email,
  password: Password,
  display_name: z.string().trim().min(1).max(100),
}).strict().refine((b) => b.password.toLowerCase() !== b.email, { message: 'password must not equal email', path: ['password'] });

const LoginBody = z.object({ email: Email, password: z.string().min(1).max(128) }).strict();

export const DEFAULT_RATE_LIMITS = Object.freeze({
  registerPerIp: { limit: 10, windowMs: 60 * 60 * 1000 },
  loginPerIp: { limit: 30, windowMs: 15 * 60 * 1000 },
  loginPerEmail: { limit: 10, windowMs: 15 * 60 * 1000 },
});

export function authRoutes({ authService, tenantsService, rateLimiter, cookieSecure, rateLimits = {} }) {
  const r = Router();
  const rl = { ...DEFAULT_RATE_LIMITS, ...rateLimits };
  const ip = (req) => req.ip;
  const bodyEmail = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : undefined);

  r.post('/auth/register',
    rateLimiter.middleware([{ name: 'register_ip', key: ip, ...rl.registerPerIp }]),
    validate({ body: RegisterBody }),
    async (req, res) => {
      const { email, password, display_name } = req.valid.body;
      const out = await authService.register({ email, password, displayName: display_name });
      res.status(201).json({ user: out.user, personal_tenant: out.personal_tenant });
    });

  r.post('/auth/login',
    rateLimiter.middleware([
      { name: 'login_ip', key: ip, ...rl.loginPerIp },
      { name: 'login_email', key: bodyEmail, ...rl.loginPerEmail },
    ]),
    validate({ body: LoginBody }),
    async (req, res) => {
      const out = await authService.login(req.valid.body);
      res.set('Set-Cookie', sessionCookie(out.token, { secure: cookieSecure, maxAgeMs: SESSION_ABSOLUTE_MS }));
      res.set('Cache-Control', 'no-store');
      res.json({ user: out.user, csrf_token: out.csrfToken });
    });

  r.post('/auth/logout', requireAuth(), async (req, res) => {
    await authService.logout(req.auth);
    res.set('Set-Cookie', clearSessionCookie(cookieSecure));
    res.status(204).end();
  });

  r.get('/auth/me', requireAuth(), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ user: req.auth.user, tenants: await tenantsService.listForUser(req.auth.user.id), csrf_token: req.auth.csrfToken });
  });

  return r;
}

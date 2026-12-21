// HTTP routes for the user panel (D55) and the owner's side of customer requests and simulated breach emails.
// Panel requests carry their own HttpOnly cookie (Path=/api/v1/portal) and their own CSRF token.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { parseCookies } from '../../utils/tokens.js';
import { forbidden, unauthorized } from '../../utils/errors.js';
import { PORTAL_COOKIE } from './portal.service.js';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const Email = z.string().trim().email().max(254);
const cookie = (token, { secure, maxAgeMs }) => [`${PORTAL_COOKIE}=${token}`, 'Path=/api/v1/portal', 'HttpOnly', 'SameSite=Strict',
  `Max-Age=${Math.floor(maxAgeMs / 1000)}`, ...(secure ? ['Secure'] : [])].join('; ');

export function portalRoutes({ portal, tenantsService, rateLimiter, cookieSecure }) {
  const r = Router();
  const perIp = (name, limit) => rateLimiter.middleware([{ name, key: (req) => req.ip, limit, windowMs: 60_000 }]);

  // Session + CSRF for panel routes.
  const session = async (req, _res, next) => {
    try {
      const p = await portal.resolve(parseCookies(req.get('cookie'))[PORTAL_COOKIE]);
      if (!p) return next(unauthorized('Sign in to your user panel'));
      if (UNSAFE.has(req.method) && !portal.checkCsrf(p, req.get('x-portal-csrf'))) return next(forbidden('Missing or invalid CSRF token'));
      req.portal = p;
      next();
    } catch (err) { next(err); }
  };

  r.post('/portal/auth/start', perIp('portal_start', 10), validate({ body: z.object({ email: Email }).strict() }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await portal.start(req.valid.body));
  });
  r.post('/portal/auth/verify', perIp('portal_verify', 20), validate({ body: z.object({ email: Email, code: z.string().regex(/^\d{6}$/) }).strict() }), async (req, res) => {
    const out = await portal.verify(req.valid.body);
    res.set('Cache-Control', 'no-store');
    res.set('Set-Cookie', cookie(out.token, { secure: cookieSecure, maxAgeMs: out.max_age_ms }));
    res.json({ csrf_token: out.csrf });
  });
  r.post('/portal/auth/logout', session, async (req, res) => {
    await portal.logout(parseCookies(req.get('cookie'))[PORTAL_COOKIE]);
    res.set('Set-Cookie', cookie('', { secure: cookieSecure, maxAgeMs: 0 }));
    res.status(204).end();
  });
  r.get('/portal/me', session, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const data = await portal.me(req.portal);
    res.json({ ...data, csrf_token: await portal.rotateCsrf(parseCookies(req.get('cookie'))[PORTAL_COOKIE]) });
  });
  r.get('/portal/export', session, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Disposition', `attachment; filename="my-data-${req.portal.ref}.json"`);
    res.json(await portal.exportMine(req.portal));
  });
  r.post('/portal/requests', session, validate({ body: z.object({ kind: z.literal('deletion'), reason: z.string().trim().max(1000).optional() }).strict() }), async (req, res) => {
    res.status(201).json(await portal.requestDeletion(req.portal, req.valid.body));
  });
  r.post('/portal/requests/:id/withdraw', session, validate({ params: z.object({ id: z.uuid() }), body: z.object({}).strict() }), async (req, res) => {
    res.json(await portal.withdraw(req.portal, req.valid.params.id));
  });
  r.post('/portal/messages/:id/read', session, validate({ params: z.object({ id: z.uuid() }), body: z.object({}).strict() }), async (req, res) => {
    res.json(await portal.markRead(req.portal, req.valid.params.id));
  });

  // Owner side.
  const scoped = [requireAuth(), tenantContext(tenantsService)];
  const T = z.object({ tenantId: z.uuid() });
  r.get('/tenants/:tenantId/subject-requests', ...scoped, requirePermission('lineage.manage'), validate({ params: T }), async (req, res) => {
    res.json({ requests: await portal.listRequests(req.ctx.tenant.id) });
  });
  r.post('/tenants/:tenantId/subject-requests/:id/decide', ...scoped, requirePermission('lineage.manage'),
    validate({ params: T.extend({ id: z.uuid() }), body: z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(1000).optional(), confirm: z.string().max(200).optional() }).strict() }),
    async (req, res) => { res.json(await portal.decide(req.ctx, req.valid.params.id, req.valid.body)); });
  r.post('/tenants/:tenantId/incidents/:incidentId/notify', ...scoped, requirePermission('incidents.decide'),
    validate({ params: T.extend({ incidentId: z.uuid() }), body: z.object({ ai_wording: z.boolean().optional() }).strict() }), async (req, res) => {
      res.json(await portal.notifyAffected(req.ctx, req.valid.params.incidentId, { useAi: req.valid.body.ai_wording === true }));
    });
  r.get('/tenants/:tenantId/incidents/:incidentId/notifications', ...scoped, requirePermission('incidents.read'),
    validate({ params: T.extend({ incidentId: z.uuid() }) }), async (req, res) => {
      res.json(await portal.notificationCount(req.ctx.tenant.id, req.valid.params.incidentId));
    });
  return r;
}

// Service tokens: per-tenant machine credentials for integrations (seed hook, ML engine, …).
// The plaintext token is returned once at creation; only its SHA-256 is stored.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant, withSystem } from '../../db/context.js';
import { newToken, tokenHash } from '../../utils/tokens.js';
import { AppError, notFound, unauthorized } from '../../utils/errors.js';

export const SERVICE_TOKEN_PREFIX = 'wimd_st_';
const COLS = 'id, tenant_id, name, source, created_by, created_at, last_used_at, revoked_at';

export function createServiceTokenService({ pool, audit }) {
  async function create(ctx, { name, source }) {
    if (ctx.tenant.mode !== 'enterprise') throw new AppError(409, 'personal_tenant', 'Service tokens are only available to enterprise tenants');
    const token = newToken(SERVICE_TOKEN_PREFIX);
    const row = await withTenant(pool, ctx.tenant.id, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO service_tokens (tenant_id, name, source, token_hash, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING ${COLS}`,
        [ctx.tenant.id, name, source, tokenHash(token), ctx.user.id],
      );
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'service_token.created', target: { type: 'service_token', id: rows[0].id }, details: { source } });
      return rows[0];
    });
    return { ...row, token };
  }

  const list = (ctx) => withTenant(pool, ctx.tenant.id, async (c) => (await c.query(`SELECT ${COLS} FROM service_tokens WHERE tenant_id = $1 ORDER BY created_at`, [ctx.tenant.id])).rows);

  async function revoke(ctx, id) {
    await withTenant(pool, ctx.tenant.id, async (c) => {
      const { rowCount } = await c.query('UPDATE service_tokens SET revoked_at = now() WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL', [id, ctx.tenant.id]);
      if (!rowCount) throw notFound('Active service token not found');
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'service_token.revoked', target: { type: 'service_token', id } });
    });
  }

  // Looks up a bearer token. Runs in system context because the tenant is not known until the token is found.
  async function authenticate(token) {
    if (typeof token !== 'string' || !token.startsWith(SERVICE_TOKEN_PREFIX) || token.length > 100) return null;
    const row = await withSystem(pool, async (c) => (await c.query(
      `SELECT t.id, t.tenant_id, t.source, n.mode FROM service_tokens t JOIN tenants n ON n.id = t.tenant_id
       WHERE t.token_hash = $1 AND t.revoked_at IS NULL`, [tokenHash(token)],
    )).rows[0]);
    if (!row || row.mode !== 'enterprise') return null;
    await withTenant(pool, row.tenant_id, (c) => c.query("UPDATE service_tokens SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '60 seconds')", [row.id]));
    return { id: row.id, tenantId: row.tenant_id, source: row.source };
  }

  return { create, list, revoke, authenticate };
}

export function requireServiceToken(serviceTokens) {
  return async (req, _res, next) => {
    try {
      const m = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
      const st = m ? await serviceTokens.authenticate(m[1]) : null;
      if (!st) return next(unauthorized('Valid service token required'));
      req.service = st;
      next();
    } catch (err) { next(err); }
  };
}

const CreateBody = z.object({ name: z.string().trim().min(1).max(100), source: z.enum(['seed_hook', 'extension', 'desktop', 'ml_engine']) }).strict();
const IdParams = z.object({ tenantId: z.uuid(), tokenId: z.uuid() });

export function serviceTokenRoutes({ serviceTokens, tenantsService }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService), requirePermission('service_tokens.manage')];
  r.get('/tenants/:tenantId/service-tokens', ...scoped, async (req, res) => res.json({ service_tokens: await serviceTokens.list(req.ctx) }));
  r.post('/tenants/:tenantId/service-tokens', ...scoped, validate({ body: CreateBody }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await serviceTokens.create(req.ctx, req.valid.body));
  });
  r.delete('/tenants/:tenantId/service-tokens/:tokenId', ...scoped, validate({ params: IdParams }), async (req, res) => {
    await serviceTokens.revoke(req.ctx, req.valid.params.tokenId);
    res.status(204).end();
  });
  return r;
}

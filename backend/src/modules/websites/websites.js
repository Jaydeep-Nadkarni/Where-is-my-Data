// Website and tracker intelligence from extension telemetry. Every row is evidence level 1 (destination
// observed); categories come from the curated registry and are labelled as such.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';
import { REGISTRY_VERSION } from '@wimd/shared/trackers';

export function createWebsitesService({ pool }) {
  const summary = (tenantId, days) => withTenant(pool, tenantId, async (c) => {
    const since = `${days} days`;
    const totals = (await c.query(
      `SELECT count(DISTINCT page_site)::int AS sites, COALESCE(sum(count),0)::int AS requests,
              COALESCE(sum(count) FILTER (WHERE third_party),0)::int AS third_party_requests,
              COALESCE(sum(count) FILTER (WHERE tracker_category IS NOT NULL),0)::int AS tracker_requests,
              count(DISTINCT request_site) FILTER (WHERE tracker_category IS NOT NULL)::int AS tracker_domains
       FROM website_connections WHERE tenant_id = $1 AND day > current_date - $2::interval`, [tenantId, since])).rows[0];
    const sites = (await c.query(
      `SELECT page_site, sum(count)::int AS requests,
              count(DISTINCT request_site) FILTER (WHERE third_party)::int AS third_party_domains,
              count(DISTINCT request_site) FILTER (WHERE tracker_category IS NOT NULL)::int AS tracker_domains,
              array_remove(array_agg(DISTINCT tracker_entity), NULL) AS tracker_entities, max(last_seen) AS last_seen
       FROM website_connections WHERE tenant_id = $1 AND day > current_date - $2::interval
       GROUP BY page_site ORDER BY tracker_domains DESC, requests DESC LIMIT 200`, [tenantId, since])).rows;
    const categories = (await c.query(
      `SELECT tracker_category AS category, count(DISTINCT request_site)::int AS domains, sum(count)::int AS requests
       FROM website_connections WHERE tenant_id = $1 AND tracker_category IS NOT NULL AND day > current_date - $2::interval
       GROUP BY 1 ORDER BY 3 DESC`, [tenantId, since])).rows;
    return { days, registry_version: REGISTRY_VERSION, evidence_level: 1, totals, sites, categories };
  });

  const site = (tenantId, pageSite, days) => withTenant(pool, tenantId, async (c) => ({
    page_site: pageSite, days, evidence_level: 1, registry_version: REGISTRY_VERSION,
    destinations: (await c.query(
      `SELECT request_site, array_agg(DISTINCT request_host) AS hosts, bool_or(third_party) AS third_party,
              max(tracker_category) AS tracker_category, max(tracker_entity) AS tracker_entity,
              array_agg(DISTINCT request_type) AS request_types, sum(count)::int AS requests, min(first_seen) AS first_seen, max(last_seen) AS last_seen
       FROM website_connections WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval
       GROUP BY request_site ORDER BY (max(tracker_category) IS NULL), bool_or(third_party) DESC, sum(count) DESC`, [tenantId, pageSite, `${days} days`])).rows,
  }));
  return { summary, site };
}

const Q = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
const SiteParams = z.object({ tenantId: z.uuid(), site: z.string().min(1).max(253).regex(/^[a-z0-9.:[\]-]+$/) });

export function websitesRoutes({ tenantsService, websites }) {
  const r = Router();
  const read = [requireAuth(), tenantContext(tenantsService), requirePermission('websites.read')];
  r.get('/tenants/:tenantId/websites', ...read, validate({ query: Q }), async (req, res) => res.json(await websites.summary(req.ctx.tenant.id, req.valid.query.days)));
  r.get('/tenants/:tenantId/websites/:site', ...read, validate({ params: SiteParams, query: Q }), async (req, res) => res.json(await websites.site(req.ctx.tenant.id, req.valid.params.site, req.valid.query.days)));
  return r;
}

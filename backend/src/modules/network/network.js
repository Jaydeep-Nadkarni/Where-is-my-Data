// Device-level network view from the desktop agent: which programs connected where. Metadata only (no volume,
// no content). "New" = first time this program was seen talking to this destination within the window.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';

export function createNetworkService({ pool }) {
  const summary = (tenantId, days) => withTenant(pool, tenantId, async (c) => {
    const p = [tenantId, `${days} days`];
    const W = 'tenant_id = $1 AND day > current_date - $2::interval';
    const totals = (await c.query(`SELECT count(DISTINCT process)::int AS processes, count(DISTINCT remote_ip)::int AS endpoints,
        COALESCE(sum(connections),0)::int AS connections, count(DISTINCT remote_site) FILTER (WHERE tracker_category IS NOT NULL)::int AS tracker_domains
      FROM device_net_connections WHERE ${W}`, p)).rows[0];
    const processes = (await c.query(`SELECT process, count(DISTINCT remote_ip)::int AS endpoints, count(DISTINCT COALESCE(remote_site, host(remote_ip)))::int AS sites,
        sum(connections)::int AS connections, array_remove(array_agg(DISTINCT tracker_entity), NULL) AS tracker_entities, max(last_seen) AS last_seen
      FROM device_net_connections WHERE ${W} GROUP BY process ORDER BY sum(connections) DESC LIMIT 200`, p)).rows;
    const destinations = (await c.query(`SELECT process, COALESCE(remote_site, host(remote_ip)) AS destination, (remote_site IS NULL) AS unresolved,
        array_agg(DISTINCT remote_port) AS ports, scope, max(tracker_category) AS tracker_category, max(tracker_entity) AS tracker_entity,
        sum(connections)::int AS connections, min(first_seen) AS first_seen, max(last_seen) AS last_seen,
        (min(first_seen) > now() - interval '24 hours') AS new_24h
      FROM device_net_connections WHERE ${W} GROUP BY process, COALESCE(remote_site, host(remote_ip)), (remote_site IS NULL), scope
      ORDER BY new_24h DESC, max(last_seen) DESC LIMIT 500`, p)).rows;
    return { days, evidence_level: 1, host_source: 'reverse_dns', totals, processes, destinations };
  });
  return { summary };
}

const Q = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
export function networkRoutes({ tenantsService, network }) {
  const r = Router();
  r.get('/tenants/:tenantId/network', requireAuth(), tenantContext(tenantsService), requirePermission('devices.read'), validate({ query: Q }),
    async (req, res) => res.json(await network.summary(req.ctx.tenant.id, req.valid.query.days)));
  return r;
}

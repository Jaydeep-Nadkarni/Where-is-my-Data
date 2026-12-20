// Device-level network view from the desktop agent: which programs connected where. Metadata only (no volume,
// no content). "New" = first time this program was seen talking to this destination within the window.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';

// D62 feature 14: per-program privacy score. Starts at 100; every deduction is listed with its reason.
export const APP_SCORE_VERSION = 'app-score-v1';
const INSECURE_PORTS = new Set([21, 23, 80, 110, 143]);
export function scoreApp({ trackers = [], idle = 0, countries = [], endpoints = 0, unresolved = 0, insecure = [] }) {
  const deductions = [];
  const add = (points, reason) => { if (points > 0) deductions.push({ points, reason }); };
  add(Math.min(48, trackers.length * 12), `Talks to ${trackers.length} tracking compan${trackers.length === 1 ? 'y' : 'ies'}: ${trackers.slice(0, 4).join(', ')}`);
  add(idle > 0 ? 10 : 0, `Kept opening connections while you were away (${idle} time${idle === 1 ? '' : 's'})`);
  add(insecure.length ? 10 : 0, `Uses unencrypted connections (port ${insecure.slice(0, 3).join(', ')})`);
  add(countries.length > 3 ? 5 : 0, `Connects to ${countries.length} countries`);
  add(endpoints > 5 && unresolved / endpoints > 0.5 ? 5 : 0, 'Most destinations have no public name');
  const score = Math.max(0, 100 - deductions.reduce((a, d) => a + d.points, 0));
  return { version: APP_SCORE_VERSION, score, level: score < 50 ? 'risky' : score < 80 ? 'caution' : 'good', deductions };
}

export function createNetworkService({ pool }) {
  const summary = (tenantId, days) => withTenant(pool, tenantId, async (c) => {
    const p = [tenantId, `${days} days`];
    const W = 'tenant_id = $1 AND day > current_date - $2::interval';
    const totals = (await c.query(`SELECT count(DISTINCT process)::int AS processes, count(DISTINCT remote_ip)::int AS endpoints,
        COALESCE(sum(connections),0)::int AS connections, count(DISTINCT remote_site) FILTER (WHERE tracker_category IS NOT NULL)::int AS tracker_domains
      FROM device_net_connections WHERE ${W}`, p)).rows[0];
    const processes = (await c.query(`SELECT process, count(DISTINCT remote_ip)::int AS endpoints, count(DISTINCT COALESCE(remote_site, host(remote_ip)))::int AS sites,
        sum(connections)::int AS connections, array_remove(array_agg(DISTINCT tracker_entity), NULL) AS tracker_entities, max(last_seen) AS last_seen,
        sum(idle_connections)::int AS idle_connections, array_remove(array_agg(DISTINCT country), NULL) AS countries,
        count(DISTINCT remote_ip) FILTER (WHERE remote_host IS NULL AND scope = 'public')::int AS unresolved,
        array_remove(array_agg(DISTINCT remote_port) FILTER (WHERE scope = 'public'), NULL) AS ports
      FROM device_net_connections WHERE ${W} GROUP BY process ORDER BY sum(connections) DESC LIMIT 200`, p)).rows
      .map(({ ports, ...r }) => ({ ...r, privacy: scoreApp({ trackers: r.tracker_entities, idle: r.idle_connections, countries: r.countries, endpoints: r.endpoints, unresolved: r.unresolved, insecure: ports.filter((x) => INSECURE_PORTS.has(x)) }) }));
    // D62 feature 16: where connections go, by country (offline GeoIP, approximate).
    const countries = (await c.query(`SELECT country, count(DISTINCT process)::int AS programs, count(DISTINCT remote_ip)::int AS endpoints, sum(connections)::int AS connections,
        array_remove(array_agg(DISTINCT tracker_entity), NULL) AS tracker_entities
      FROM device_net_connections WHERE ${W} AND country IS NOT NULL GROUP BY country ORDER BY sum(connections) DESC`, p)).rows;
    // D62 feature 17: activity while the computer was idle (no keyboard or mouse for 5+ minutes).
    const idle = (await c.query(`SELECT process, COALESCE(remote_site, host(remote_ip)) AS destination, max(tracker_entity) AS tracker_entity, sum(idle_connections)::int AS times, max(last_seen) AS last_seen
      FROM device_net_connections WHERE ${W} AND idle_connections > 0 GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 100`, p)).rows;
    const destinations = (await c.query(`SELECT process, COALESCE(remote_site, host(remote_ip)) AS destination, (remote_site IS NULL) AS unresolved,
        array_agg(DISTINCT remote_port) AS ports, scope, max(tracker_category) AS tracker_category, max(tracker_entity) AS tracker_entity,
        sum(connections)::int AS connections, min(first_seen) AS first_seen, max(last_seen) AS last_seen,
        (min(first_seen) > now() - interval '24 hours') AS new_24h
      FROM device_net_connections WHERE ${W} GROUP BY process, COALESCE(remote_site, host(remote_ip)), (remote_site IS NULL), scope
      ORDER BY new_24h DESC, max(last_seen) DESC LIMIT 500`, p)).rows;
    return { days, evidence_level: 1, host_source: 'reverse_dns', geo_source: 'GeoLite2 country (offline, approximate)', score_version: APP_SCORE_VERSION, totals, processes, destinations, countries, idle };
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

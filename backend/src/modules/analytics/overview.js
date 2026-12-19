// Overview metrics for the dashboard. Every number is a live count from the governance database; nothing is hardcoded.
import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';

const countsBy = async (c, sql, tenantId) => Object.fromEntries((await c.query(sql, [tenantId])).rows.map((r) => [r.k, r.n]));

export function createOverviewService({ pool }) {
  const overview = (tenantId) => withTenant(pool, tenantId, async (c) => {
    const one = async (sql) => (await c.query(sql, [tenantId])).rows[0];
    return {
      generated_at: new Date().toISOString(),
      integration: await one("SELECT count(*)::int AS registered FROM integrations WHERE tenant_id = $1 AND kind = 'seed_app'"),
      assets: await one('SELECT count(*)::int AS total, COALESCE(sum(cardinality(personal_fields)),0)::int AS personal_fields FROM data_assets WHERE tenant_id = $1'),
      subjects: await one('SELECT count(*)::int AS known, count(*) FILTER (WHERE erased_at IS NOT NULL)::int AS erased, count(*) FILTER (WHERE legal_hold)::int AS on_hold FROM data_subjects WHERE tenant_id = $1'),
      consent: {
        purposes: (await one('SELECT count(*)::int AS n FROM consent_purposes WHERE tenant_id = $1')).n,
        fields: await countsBy(c, "SELECT CASE WHEN granted THEN 'granted' ELSE 'withdrawn' END AS k, count(*)::int AS n FROM consent_records WHERE tenant_id = $1 GROUP BY 1", tenantId),
        decisions_24h: await countsBy(c, "SELECT CASE WHEN allowed THEN 'allowed' ELSE 'denied' END AS k, count(*)::int AS n FROM consent_decisions WHERE tenant_id = $1 AND decided_at > now() - interval '24 hours' GROUP BY 1", tenantId),
      },
      erasure: await countsBy(c, 'SELECT status AS k, count(*)::int AS n FROM erasure_requests WHERE tenant_id = $1 GROUP BY 1', tenantId),
      retention: await countsBy(c, 'SELECT status AS k, count(*)::int AS n FROM retention_schedules WHERE tenant_id = $1 GROUP BY 1', tenantId),
      incidents: {
        by_status: await countsBy(c, 'SELECT status AS k, count(*)::int AS n FROM incidents WHERE tenant_id = $1 GROUP BY 1', tenantId),
        open_by_severity: await countsBy(c, "SELECT severity AS k, count(*)::int AS n FROM incidents WHERE tenant_id = $1 AND status NOT IN ('RESOLVED','FALSE_POSITIVE') GROUP BY 1", tenantId),
      },
      events: {
        last_24h: (await one("SELECT count(*)::int AS n FROM ingested_events WHERE tenant_id = $1 AND occurred_at > now() - interval '24 hours'")).n,
        by_day: (await c.query(
          `SELECT to_char(date_trunc('day', occurred_at), 'YYYY-MM-DD') AS day, count(*)::int AS n FROM ingested_events
           WHERE tenant_id = $1 AND occurred_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1`, [tenantId])).rows,
      },
    };
  });
  return { overview };
}

export function overviewRoutes({ tenantsService, overviewService }) {
  const r = Router();
  r.get('/tenants/:tenantId/overview', requireAuth(), tenantContext(tenantsService), requirePermission('tenant.read'), async (req, res) => {
    res.json(await overviewService.overview(req.ctx.tenant.id));
  });
  return r;
}

// Notification centre and alerts worker (D62, features 20 and 25, plus the alert parts of 13, 15, 17, 18).
// The worker scans each tenant that has something to watch and raises notifications from deterministic rules.
// Each alert has a dedup key, so re-scanning never repeats it. Alerts are signals worth a look, not findings.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withSystem, withTenant } from '../../db/context.js';
import { siteHistory } from '../websites/websites.js';

export const ALERT_KINDS = {
  incident: 'New incident detected',
  staff_spike: 'Staff member touched far more records than usual',
  desktop_tracker: 'A program contacted a tracking company for the first time',
  idle_tracker: 'A tracker was contacted while you were away',
  safety_drop: "A website's safety score dropped",
  consent_tracking: 'A website tracked you before you answered its cookie banner',
  retention_due: 'Customers kept longer than your retention period',
};

export function createNotificationsService({ pool, governance, network, lineage, logger, onChange }) {
  const getSettings = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    'SELECT retention_days, alerts_off FROM tenant_settings WHERE tenant_id = $1', [tenantId])).rows[0] ?? { retention_days: 730, alerts_off: [] });

  const updateSettings = (tenantId, { retention_days, alerts_off }) => withTenant(pool, tenantId, async (c) => (await c.query(
    `INSERT INTO tenant_settings (tenant_id, retention_days, alerts_off) VALUES ($1, COALESCE($2::int, 730), COALESCE($3::text[], '{}'))
     ON CONFLICT (tenant_id) DO UPDATE SET retention_days = COALESCE($2::int, tenant_settings.retention_days), alerts_off = COALESCE($3::text[], tenant_settings.alerts_off), updated_at = now()
     RETURNING retention_days, alerts_off`, [tenantId, retention_days ?? null, alerts_off ?? null])).rows[0]);

  async function raise(tenantId, list) {
    if (!list.length) return 0;
    const off = new Set((await getSettings(tenantId)).alerts_off);
    const n = await withTenant(pool, tenantId, async (c) => {
      let added = 0;
      for (const a of list.filter((x) => !off.has(x.kind))) {
        const r = await c.query(
          `INSERT INTO notifications (tenant_id, kind, severity, title, body, link, evidence, dedup_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (tenant_id, dedup_key) DO NOTHING`, [tenantId, a.kind, a.severity, a.title.slice(0, 200), a.body.slice(0, 2000), a.link ?? null, a.evidence ?? {}, a.dedup_key]);
        added += r.rowCount;
      }
      return added;
    });
    if (n) onChange?.(tenantId);
    return n;
  }

  // Every rule reads only this tenant's data. A rule that fails is logged and skipped; the others still run.
  async function scanTenant(tenantId) {
    const ctx = { tenant: { id: tenantId } };
    const alerts = [];
    const rule = async (name, fn) => { try { await fn(); } catch (err) { if (err.status !== 409) logger?.warn({ rule: name, err: err.message }, 'alert rule failed'); } };

    await rule('incident', async () => {
      const rows = await withTenant(pool, tenantId, async (c) => (await c.query(
        `SELECT id, title, severity, detection_reason FROM incidents WHERE tenant_id = $1 AND status = 'DETECTED' AND first_seen > now() - interval '7 days' ORDER BY first_seen DESC LIMIT 20`, [tenantId])).rows);
      for (const i of rows) alerts.push({ kind: 'incident', severity: i.severity === 'high' || i.severity === 'critical' ? 'critical' : 'warning', title: `Suspicious activity: ${i.title}`, body: `${i.detection_reason}. Suspicious, not a confirmed breach: review it on the Incidents page.`, link: `/incidents/${i.id}`, evidence: { incident_id: i.id }, dedup_key: `incident:${i.id}` });
    });
    await rule('staff_spike', async () => {
      const b = await governance.staffBaseline(ctx);
      for (const a of b.actors.filter((x) => x.spike)) alerts.push({ kind: 'staff_spike', severity: 'critical', title: `${a.actor_id} touched ${a.today} records today`, body: `About ${a.times_usual ?? 'many'}x their usual ${a.usual_per_day} records a day over the last ${a.active_days} active days. Check whether this was planned work.${a.actor_verified ? '' : ' The staff identity was not verified by the shop.'}`, link: '/security/staff', evidence: a, dedup_key: `staff:${a.actor_id}:${b.today}` });
    });
    await rule('desktop', async () => {
      const n = await network.summary(tenantId, 30);
      for (const d of n.destinations.filter((x) => x.new_24h && x.tracker_entity)) alerts.push({ kind: 'desktop_tracker', severity: 'warning', title: `${d.process} contacted ${d.tracker_entity}`, body: `First seen in the last 24 hours: ${d.process} connected to ${d.destination} (${d.tracker_category.replace('_', ' ')}). Name from reverse DNS; content is not visible.`, link: '/security', evidence: { process: d.process, destination: d.destination, first_seen: d.first_seen }, dedup_key: `desktop:${d.process}:${d.tracker_entity}` });
      for (const d of n.idle.filter((x) => x.tracker_entity)) alerts.push({ kind: 'idle_tracker', severity: 'warning', title: `${d.process} contacted ${d.tracker_entity} while you were away`, body: `${d.times} new connection${d.times > 1 ? 's' : ''} to ${d.destination} after 5+ minutes without keyboard or mouse use.`, link: '/security', evidence: d, dedup_key: `idle:${d.process}:${d.destination}:${new Date(d.last_seen).toISOString().slice(0, 10)}` });
    });
    await rule('websites', async () => {
      const sites = await withTenant(pool, tenantId, async (c) => {
        const today = (await c.query('SELECT DISTINCT page_site FROM website_connections WHERE tenant_id = $1 AND day >= current_date - 1 LIMIT 50', [tenantId])).rows.map((r) => r.page_site);
        const out = [];
        for (const s of today) out.push({ site: s, history: await siteHistory(c, tenantId, s, 30) });
        const consent = (await c.query(
          `SELECT page_site, array_agg(DISTINCT t ORDER BY t) AS trackers FROM consent_observations, unnest(trackers_before) t
           WHERE tenant_id = $1 AND banner AND day >= current_date - 1 GROUP BY 1 LIMIT 50`, [tenantId])).rows;
        return { out, consent };
      });
      for (const { site, history } of sites.out) {
        if (history.length < 2) continue;
        const last = history[history.length - 1]; const before = history.slice(0, -1);
        const usual = Math.round(before.reduce((s, h) => s + h.score, 0) / before.length);
        const newTrackers = last.trackers.filter((t) => !before.some((h) => h.trackers.includes(t)));
        if (usual - last.score >= 15) alerts.push({ kind: 'safety_drop', severity: last.level === 'risky' ? 'critical' : 'warning', title: `${site} dropped to ${last.score}/100`, body: `Usually about ${usual}/100.${newTrackers.length ? ` New tracking companies: ${newTrackers.join(', ')}.` : ''}`, link: `/websites/${encodeURIComponent(site)}`, evidence: { site, usual, today: last }, dedup_key: `drop:${site}:${last.day}` });
      }
      for (const c of sites.consent) alerts.push({ kind: 'consent_tracking', severity: 'info', title: `${c.page_site} loaded ${c.trackers.length} tracker${c.trackers.length > 1 ? 's' : ''} before you answered its cookie banner`, body: `${c.trackers.join(', ')}. Inferred from timing.`, link: `/websites/${encodeURIComponent(c.page_site)}`, evidence: c, dedup_key: `consent:${c.page_site}` });
    });
    await rule('retention', async () => {
      const registered = await withTenant(pool, tenantId, (c) => lineage.integrationFor(c, tenantId));
      if (!registered) return;
      const r = await governance.retention(ctx);
      if (r.due) alerts.push({ kind: 'retention_due', severity: 'info', title: `${r.due} customers are past your ${r.retention_days}-day retention period`, body: 'No recorded activity in that time. Review them on Seed Data; nothing is deleted automatically.', link: '/seed', evidence: { due: r.due, retention_days: r.retention_days }, dedup_key: `retention:${r.retention_days}:${new Date().toISOString().slice(0, 7)}` });
    });
    return raise(tenantId, alerts);
  }

  async function scanAll() {
    const tenants = await withSystem(pool, async (c) => (await c.query('SELECT wimd_tenants_to_watch() AS id')).rows.map((r) => r.id));
    let added = 0;
    for (const t of tenants) added += await scanTenant(t);
    return { tenants: tenants.length, added };
  }

  function startWorker({ intervalMs = 60_000 } = {}) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try { const r = await scanAll(); if (r.added) logger?.info(r, 'alerts raised'); } catch (err) { logger?.error({ err: err.message }, 'alerts worker failed'); } finally { running = false; }
    };
    const timer = setInterval(tick, intervalMs); timer.unref();
    setTimeout(tick, 5000).unref();
    return () => clearInterval(timer);
  }

  const list = (tenantId, { unread = false, limit = 100 } = {}) => withTenant(pool, tenantId, async (c) => ({
    unread: (await c.query('SELECT count(*)::int AS n FROM notifications WHERE tenant_id = $1 AND read_at IS NULL', [tenantId])).rows[0].n,
    items: (await c.query(`SELECT id, kind, severity, title, body, link, evidence, created_at, read_at FROM notifications WHERE tenant_id = $1 AND ($2::bool = false OR read_at IS NULL)
      ORDER BY created_at DESC LIMIT $3`, [tenantId, unread, limit])).rows,
  }));
  const markRead = (tenantId, ids) => withTenant(pool, tenantId, async (c) => (await c.query(
    'UPDATE notifications SET read_at = now() WHERE tenant_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))', [tenantId, ids ?? null])).rowCount);

  return { scanTenant, scanAll, startWorker, list, markRead, getSettings, updateSettings };
}

const Settings = z.object({ retention_days: z.number().int().min(30).max(3650).optional(), alerts_off: z.array(z.enum(Object.keys(ALERT_KINDS))).max(20).optional() }).strict();
const ReadBody = z.object({ ids: z.array(z.uuid()).min(1).max(200).optional() }).strict();

export function notificationsRoutes({ tenantsService, notifications, onChange }) {
  const r = Router();
  const scope = [requireAuth(), tenantContext(tenantsService), requirePermission('tenant.read')];
  r.get('/tenants/:tenantId/notifications', ...scope, async (req, res) => res.json(await notifications.list(req.ctx.tenant.id, { unread: req.query.unread === '1' })));
  r.post('/tenants/:tenantId/notifications/read', ...scope, validate({ body: ReadBody }), async (req, res) => {
    const n = await notifications.markRead(req.ctx.tenant.id, req.valid.body.ids); onChange?.(req.ctx.tenant.id); res.json({ marked: n });
  });
  r.post('/tenants/:tenantId/notifications/scan', ...scope, async (req, res) => res.json({ added: await notifications.scanTenant(req.ctx.tenant.id) }));
  r.get('/tenants/:tenantId/settings', ...scope, async (req, res) => res.json({ ...(await notifications.getSettings(req.ctx.tenant.id)), alert_kinds: ALERT_KINDS }));
  r.put('/tenants/:tenantId/settings', ...scope, validate({ body: Settings }), async (req, res) => res.json({ ...(await notifications.updateSettings(req.ctx.tenant.id, req.valid.body)), alert_kinds: ALERT_KINDS }));
  return r;
}

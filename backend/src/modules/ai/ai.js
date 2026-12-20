// AI/ML integration: privacy policy reports and anomaly ranking, computed by the Python ML engine.
// Outputs are advisory. Policy claims are "what the policy says" (unverified); the observed-vs-declared
// comparison is an inference from level-1 connection evidence; anomaly scores rank actors for a human and
// never open, confirm or close incidents.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';
import { AppError, notFound, unavailable } from '../../utils/errors.js';
import { registrableDomain } from '@wimd/shared/domains';
import { SENSITIVE_FIELDS } from '../incidents/rules.js';

const TRACKER_TO_CLAUSE = { advertising: 'third_party_sharing', analytics: 'cookies_tracking', social: 'third_party_sharing', tag_manager: 'cookies_tracking', session_replay: 'cookies_tracking', customer_data: 'third_party_sharing' };

// Compares what the policy names with what the browser extension observed on the same site.
export function compare(report, observed) {
  const named = new Set(report.named_third_parties);
  const found = new Set(report.categories_found);
  const undeclared = observed.filter((o) => o.tracker_entity && !named.has(o.tracker_entity)).map((o) => ({ entity: o.tracker_entity, category: o.tracker_category, domains: o.domains }));
  const missingClauses = [...new Set(observed.map((o) => TRACKER_TO_CLAUSE[o.tracker_category]).filter((c) => c && !found.has(c)))];
  return {
    basis: 'observed connections (evidence level 1) vs entities named in the policy text',
    observed_tracker_entities: observed.length,
    named_and_observed: observed.filter((o) => named.has(o.tracker_entity)).map((o) => o.tracker_entity),
    observed_not_named: undeclared,
    expected_clauses_missing: missingClauses,
    caveat: 'A company not named may still be covered by a generic phrase such as "advertising partners". This is a prompt for review, not a finding of non-compliance.',
  };
}

// Per-actor, per-day feature rows from ingested seed telemetry (deterministic).
export function features(events) {
  const by = new Map();
  for (const e of events) {
    const day = new Date(e.occurred_at).toISOString().slice(0, 10);
    const key = `${e.actor_id}|${day}`;
    const f = by.get(key) ?? { key, actor_id: e.actor_id, day, events: 0, records: 0, subjects: new Set(), exports: 0, sensitive: new Set(), off: 0 };
    const p = e.payload ?? {};
    f.events += 1;
    f.records += Number.isFinite(Number(p.rows)) ? Number(p.rows) : 1;
    if (p.subject_ref) f.subjects.add(String(p.subject_ref));
    if (e.type === 'seed.admin_export') { f.exports += 1; if (p.table === 'users' && Array.isArray(p.record_ids)) p.record_ids.forEach((id) => f.subjects.add(String(id))); }
    (Array.isArray(p.columns) ? p.columns : []).forEach((c) => SENSITIVE_FIELDS.has(c) && f.sensitive.add(c));
    const h = new Date(e.occurred_at).getUTCHours() + new Date(e.occurred_at).getUTCMinutes() / 60;
    if (h < 3.5 || h >= 14) f.off += 1; // outside 09:00–19:30 IST
    by.set(key, f);
  }
  return [...by.values()].map((f) => ({ key: f.key, actor_id: f.actor_id, day: f.day, features: { events: f.events, records: f.records, distinct_subjects: f.subjects.size, exports: f.exports, sensitive_fields: f.sensitive.size, off_hours_share: f.events ? f.off / f.events : 0 } }));
}

export function createAiService({ pool, audit, mlUrl, mlToken, fetchImpl = fetch }) {
  async function engine(path, body) {
    if (!mlUrl || !mlToken) throw new AppError(503, 'ml_engine_not_configured', 'ML engine is not configured: set ML_ENGINE_URL and ML_ENGINE_TOKEN');
    let res;
    try {
      res = await fetchImpl(new URL(path, mlUrl), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${mlToken}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(path === '/policy/analyse' ? 150_000 : 30_000) }); // LLM policy reading can take a while
    } catch { throw unavailable(`ML engine is not running at ${mlUrl}. Start it with start.bat or "npm run dev:ml".`); }
    const json = await res.json().catch(() => null);
    if (res.status === 422) throw new AppError(422, 'policy_rejected', String(json?.detail ?? 'ML engine refused the input'));
    if (!res.ok) throw unavailable(`ML engine answered ${res.status}`);
    return json;
  }

  async function analysePolicy(ctx, { url, site }) {
    const r = await engine('/policy/analyse', { url });
    const pageSite = site ?? registrableDomain(new URL(url).hostname);
    return withTenant(pool, ctx.tenant.id, async (c) => {
      const observed = (await c.query(
        `SELECT tracker_entity, max(tracker_category) AS tracker_category, array_agg(DISTINCT request_site) AS domains FROM website_connections
         WHERE tenant_id = $1 AND page_site = $2 AND tracker_entity IS NOT NULL GROUP BY tracker_entity ORDER BY 1`, [ctx.tenant.id, pageSite])).rows;
      const comparison = compare(r, observed);
      const row = (await c.query(
        `INSERT INTO policy_reports (tenant_id, site, requested_url, source_url, document_sha256, method, report, comparison, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at`,
        [ctx.tenant.id, pageSite, url, r.source_url, r.document_sha256, r.method, r, comparison, ctx.user.id])).rows[0];
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'policy.analysed', target: { type: 'policy_report', id: row.id }, details: { site: pageSite, sha256: r.document_sha256 } });
      return { id: row.id, created_at: row.created_at, site: pageSite, report: r, comparison };
    });
  }

  const listPolicies = (ctx) => withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
    `SELECT id, site, source_url, document_sha256, method, created_at, jsonb_array_length(report->'categories_found') AS categories_found,
            jsonb_array_length(comparison->'observed_not_named') AS observed_not_named FROM policy_reports WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`, [ctx.tenant.id])).rows);
  const getPolicy = (ctx, id) => withTenant(pool, ctx.tenant.id, async (c) => {
    const r = (await c.query('SELECT id, site, requested_url, source_url, document_sha256, method, report, comparison, created_at FROM policy_reports WHERE id = $1 AND tenant_id = $2', [id, ctx.tenant.id])).rows[0];
    if (!r) throw notFound('Policy report not found');
    return r;
  });

  async function runAnomaly(ctx, days) {
    const events = await withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
      `SELECT actor_id, type, occurred_at, payload FROM ingested_events WHERE tenant_id = $1 AND source = 'seed_hook' AND occurred_at > now() - $2::interval ORDER BY occurred_at LIMIT 50000`,
      [ctx.tenant.id, `${days} days`])).rows);
    const rows = features(events);
    const r = await engine('/anomaly/score', { rows: rows.map(({ key, features: f }) => ({ key, features: f })) });
    const meta = new Map(rows.map((x) => [x.key, x]));
    const result = { ...r, results: (r.results ?? []).map((x) => ({ ...x, actor_id: meta.get(x.key)?.actor_id, day: meta.get(x.key)?.day, features: meta.get(x.key)?.features })) };
    return withTenant(pool, ctx.tenant.id, async (c) => {
      const row = (await c.query('INSERT INTO anomaly_runs (tenant_id, window_days, status, model, result, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at',
        [ctx.tenant.id, days, result.status, result.model ?? null, result, ctx.user.id])).rows[0];
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'anomaly.run', target: { type: 'anomaly_run', id: row.id }, details: { status: result.status, rows: rows.length } });
      return { id: row.id, created_at: row.created_at, window_days: days, ...result };
    });
  }
  const latestAnomaly = (ctx) => withTenant(pool, ctx.tenant.id, async (c) => {
    const r = (await c.query('SELECT id, created_at, window_days, result FROM anomaly_runs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1', [ctx.tenant.id])).rows[0];
    return r ? { id: r.id, created_at: r.created_at, window_days: r.window_days, ...r.result } : null;
  });

  // Engine health, including whether the optional LLM policy reader is configured (no key is ever returned).
  async function health() {
    if (!mlUrl) return null;
    try {
      const r = await fetchImpl(new URL('/health', mlUrl), { signal: AbortSignal.timeout(2000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  async function reachable() {
    if (!mlUrl) return false;
    try { return (await fetchImpl(new URL('/health', mlUrl), { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
  }

  return { analysePolicy, listPolicies, getPolicy, runAnomaly, latestAnomaly, reachable, health, configured: Boolean(mlUrl && mlToken) };
}

const PolicyBody = z.object({ url: z.url({ protocol: /^https?$/ }).max(2000), site: z.string().max(253).regex(/^[a-z0-9.-]+$/).optional() }).strict();
const IdParams = z.object({ tenantId: z.uuid(), id: z.uuid() });
const RunBody = z.object({ days: z.number().int().min(1).max(90).default(30) }).strict();

export function aiRoutes({ tenantsService, ai, rateLimiter }) {
  const r = Router();
  const scoped = (perm) => [requireAuth(), tenantContext(tenantsService), requirePermission(perm)];
  const limit = rateLimiter.middleware([{ name: 'ml', key: (req) => req.auth?.user.id, limit: 20, windowMs: 60_000 }]);
  r.get('/tenants/:tenantId/ai/status', ...scoped('tenant.read'), async (req, res) => {
    const h = await ai.health();
    const llm = h?.llm?.enabled ? { provider: h.llm.provider, model: h.llm.model } : null;
    res.json({ ml_engine_configured: ai.configured, ml_engine_reachable: Boolean(h), policy_method: h?.extraction ?? 'rules-v1', policy_fallback: 'rules-v1', anomaly_model: 'IsolationForest', llm });
  });
  r.get('/tenants/:tenantId/policies', ...scoped('websites.read'), async (req, res) => res.json({ reports: await ai.listPolicies(req.ctx) }));
  r.post('/tenants/:tenantId/policies', ...scoped('websites.read'), limit, validate({ body: PolicyBody }), async (req, res) => res.status(201).json(await ai.analysePolicy(req.ctx, req.valid.body)));
  r.get('/tenants/:tenantId/policies/:id', ...scoped('websites.read'), validate({ params: IdParams }), async (req, res) => res.json(await ai.getPolicy(req.ctx, req.valid.params.id)));
  r.get('/tenants/:tenantId/anomaly', ...scoped('incidents.read'), async (req, res) => res.json({ run: await ai.latestAnomaly(req.ctx) }));
  r.post('/tenants/:tenantId/anomaly/run', ...scoped('incidents.triage'), limit, validate({ body: RunBody }), async (req, res) => res.status(201).json(await ai.runAnomaly(req.ctx, req.valid.body.days)));
  return r;
}

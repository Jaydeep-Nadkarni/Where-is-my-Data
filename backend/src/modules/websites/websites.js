// Website and tracker intelligence from extension telemetry. Every row is evidence level 1 (destination
// observed); categories come from the curated registry and are labelled as such.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';
import { REGISTRY_VERSION } from '@wimd/shared/trackers';
import { scoreSite, SAFETY_VERSION } from '@wimd/shared/safety';

// Per-site inputs for the safety score: trackers (category + company), third-party count, http pages, form kinds.
async function siteSignals(c, tenantId, since, pageSite = null) {
  const conn = (await c.query(
    `SELECT page_site, count(DISTINCT request_site) FILTER (WHERE third_party)::int AS third_parties, bool_or(insecure) AS insecure,
            COALESCE(jsonb_agg(DISTINCT jsonb_build_object('category', tracker_category, 'entity', tracker_entity, 'site', request_site))
              FILTER (WHERE tracker_category IS NOT NULL), '[]') AS trackers
     FROM website_connections WHERE tenant_id = $1 AND day > current_date - $2::interval AND ($3::text IS NULL OR page_site = $3)
     GROUP BY page_site`, [tenantId, since, pageSite])).rows;
  const forms = (await c.query(
    `SELECT page_site, array_agg(DISTINCT k) AS kinds, bool_and(secure) AS all_secure
     FROM form_submissions, unnest(kinds) k WHERE tenant_id = $1 AND day > current_date - $2::interval AND ($3::text IS NULL OR page_site = $3)
     GROUP BY page_site`, [tenantId, since, pageSite])).rows;
  const byForm = new Map(forms.map((f) => [f.page_site, f]));
  return new Map(conn.map((r) => {
    const f = byForm.get(r.page_site);
    const safety = scoreSite({ insecure: r.insecure, thirdParties: r.third_parties, trackers: r.trackers, formKinds: f?.kinds ?? [], formInsecure: f ? !f.all_secure : false });
    return [r.page_site, { safety, form_kinds: f?.kinds ?? [], trackers: r.trackers }];
  }));
}

// D62 feature 13: the site's safety score per day (each day scored only from that day's observations).
export async function siteHistory(c, tenantId, pageSite, days) {
  const conn = (await c.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, count(DISTINCT request_site) FILTER (WHERE third_party)::int AS third_parties, bool_or(insecure) AS insecure,
            COALESCE(jsonb_agg(DISTINCT jsonb_build_object('category', tracker_category, 'entity', tracker_entity, 'site', request_site))
              FILTER (WHERE tracker_category IS NOT NULL), '[]') AS trackers
     FROM website_connections WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval GROUP BY 1 ORDER BY 1`, [tenantId, pageSite, `${days} days`])).rows;
  const forms = new Map((await c.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, array_agg(DISTINCT k) AS kinds, bool_and(secure) AS all_secure FROM form_submissions, unnest(kinds) k
     WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval GROUP BY 1`, [tenantId, pageSite, `${days} days`])).rows.map((r) => [r.day, r]));
  return conn.map((r) => {
    const { day } = r; const f = forms.get(day);
    const s = scoreSite({ insecure: r.insecure, thirdParties: r.third_parties, trackers: r.trackers, formKinds: f?.kinds ?? [], formInsecure: f ? !f.all_secure : false });
    return { day, score: s.score, level: s.level, trackers: [...new Set(r.trackers.map((t) => t.entity))].sort() };
  });
}

function groupForms(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.action_host}|${r.kinds.join(',')}`;
    const g = m.get(k) ?? { action_host: r.action_host, action_site: r.action_site, kinds: r.kinds, secure: true, trackers_present: new Set(), submissions: 0, last_seen: r.last_seen };
    g.secure &&= r.secure; g.submissions += r.count; r.trackers_present.forEach((t) => g.trackers_present.add(t));
    if (r.last_seen > g.last_seen) g.last_seen = r.last_seen;
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({ ...g, trackers_present: [...g.trackers_present].sort() })).sort((a, b) => b.last_seen - a.last_seen);
}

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
    const signals = await siteSignals(c, tenantId, since);
    const ck = new Map((await c.query(
      `SELECT page_site, count(DISTINCT cookie_site || '|' || name)::int AS cookies, count(DISTINCT cookie_site || '|' || name) FILTER (WHERE tracker_entity IS NOT NULL)::int AS tracker_cookies
       FROM cookie_observations WHERE tenant_id = $1 AND day > current_date - $2::interval GROUP BY 1`, [tenantId, since])).rows.map((r) => [r.page_site, r]));
    const cs = new Map((await c.query(
      `SELECT page_site, array_agg(DISTINCT t ORDER BY t) AS t FROM consent_observations, unnest(trackers_before) t
       WHERE tenant_id = $1 AND banner AND day > current_date - $2::interval GROUP BY page_site`, [tenantId, since])).rows.map((r) => [r.page_site, r.t]));
    const fp = new Map((await c.query(
      `SELECT page_site, array_agg(DISTINCT technique ORDER BY technique) AS techniques FROM fingerprint_observations
       WHERE tenant_id = $1 AND day > current_date - $2::interval GROUP BY 1`, [tenantId, since])).rows.map((r) => [r.page_site, r.techniques]));
    for (const site of sites) {
      const sg = signals.get(site.page_site);
      site.safety = sg?.safety ?? null; site.form_kinds = sg?.form_kinds ?? []; site.fingerprinting = fp.get(site.page_site) ?? [];
      site.cookies = ck.get(site.page_site)?.cookies ?? 0; site.tracker_cookies = ck.get(site.page_site)?.tracker_cookies ?? 0; site.trackers_before_consent = cs.get(site.page_site) ?? [];
    }
    const forms = (await c.query(
      `SELECT k AS kind, count(DISTINCT page_site)::int AS sites, sum(count)::int AS submissions
       FROM form_submissions, unnest(kinds) k WHERE tenant_id = $1 AND day > current_date - $2::interval GROUP BY 1 ORDER BY 2 DESC`, [tenantId, since])).rows;
    return { days, registry_version: REGISTRY_VERSION, safety_version: SAFETY_VERSION, evidence_level: 1, totals, sites, categories, forms };
  });

  const site = (tenantId, pageSite, days) => withTenant(pool, tenantId, async (c) => ({
    page_site: pageSite, days, evidence_level: 1, registry_version: REGISTRY_VERSION,
    safety: (await siteSignals(c, tenantId, `${days} days`, pageSite)).get(pageSite)?.safety ?? null,
    // Level 2: what you submitted (kinds only, observed on your device) and which trackers were loaded on that page.
    forms: groupForms((await c.query(
      `SELECT action_host, action_site, kinds, secure, trackers_present, count, last_seen FROM form_submissions
       WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval`, [tenantId, pageSite, `${days} days`])).rows),
    // D61: fingerprinting API use by scripts on this page (inferred, evidence level 2).
    cookies: (await c.query(
      `SELECT cookie_site, name, max(days) AS days, bool_and(secure) AS secure, bool_and(http_only) AS http_only, max(same_site) AS same_site, max(tracker_entity) AS tracker_entity, max(last_seen) AS last_seen
       FROM cookie_observations WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval GROUP BY 1, 2 ORDER BY (max(tracker_entity) IS NULL), max(days) DESC NULLS LAST LIMIT 200`, [tenantId, pageSite, `${days} days`])).rows,
    consent: (await c.query(
      `SELECT bool_or(banner) AS banner_seen, sum(visits)::int AS visits, sum(visits_with_trackers_before) FILTER (WHERE banner)::int AS visits_with_trackers_before_banner,
              ARRAY(SELECT DISTINCT unnest(trackers_before) FROM consent_observations x WHERE x.tenant_id = $1 AND x.page_site = $2 AND x.banner AND x.day > current_date - $3::interval ORDER BY 1) AS trackers_before
       FROM consent_observations WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval`, [tenantId, pageSite, `${days} days`])).rows[0],
    history: await siteHistory(c, tenantId, pageSite, Math.max(days, 30)),
    fingerprinting: (await c.query(
      `SELECT technique, script_site, sum(count)::int AS times, max(last_seen) AS last_seen FROM fingerprint_observations
       WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval GROUP BY 1, 2 ORDER BY 3 DESC`, [tenantId, pageSite, `${days} days`])).rows,
    destinations: (await c.query(
      `SELECT request_site, array_agg(DISTINCT request_host) AS hosts, bool_or(third_party) AS third_party,
              max(tracker_category) AS tracker_category, max(tracker_entity) AS tracker_entity,
              array_agg(DISTINCT request_type) AS request_types, sum(count)::int AS requests, min(first_seen) AS first_seen, max(last_seen) AS last_seen
       FROM website_connections WHERE tenant_id = $1 AND page_site = $2 AND day > current_date - $3::interval
       GROUP BY request_site ORDER BY (max(tracker_category) IS NULL), bool_or(third_party) DESC, sum(count) DESC`, [tenantId, pageSite, `${days} days`])).rows,
  }));
  // D61 feature 10: tracking reach. For each tracker company, the distinct sites where your browser saw it.
  const reach = (tenantId, days) => withTenant(pool, tenantId, async (c) => {
    const rows = (await c.query(
      `SELECT tracker_entity AS company, max(tracker_category) AS category, array_agg(DISTINCT page_site ORDER BY page_site) AS sites,
              array_agg(DISTINCT request_site ORDER BY request_site) AS domains, sum(count)::int AS requests, min(first_seen) AS first_seen, max(last_seen) AS last_seen
       FROM website_connections WHERE tenant_id = $1 AND tracker_entity IS NOT NULL AND day > current_date - $2::interval
       GROUP BY 1 ORDER BY count(DISTINCT page_site) DESC, sum(count) DESC LIMIT 60`, [tenantId, `${days} days`])).rows;
    const total = (await c.query('SELECT count(DISTINCT page_site)::int AS n FROM website_connections WHERE tenant_id = $1 AND day > current_date - $2::interval', [tenantId, `${days} days`])).rows[0].n;
    return { days, evidence_level: 1, total_sites: total, companies: rows.map((r) => ({ ...r, site_count: r.sites.length, share: total ? Math.round((r.sites.length / total) * 100) : 0 })),
      basis: 'A company counts on a site when your browser connected to one of its known tracker domains while that site was open. It shows the company could see the visit, not what it received.' };
  });
  return { summary, site, reach };
}

const Q = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });
const SiteParams = z.object({ tenantId: z.uuid(), site: z.string().min(1).max(253).regex(/^[a-z0-9.:[\]-]+$/) });

export function websitesRoutes({ tenantsService, websites }) {
  const r = Router();
  const read = [requireAuth(), tenantContext(tenantsService), requirePermission('websites.read')];
  r.get('/tenants/:tenantId/websites', ...read, validate({ query: Q }), async (req, res) => res.json(await websites.summary(req.ctx.tenant.id, req.valid.query.days)));
  r.get('/tenants/:tenantId/tracking-reach', ...read, validate({ query: Q }), async (req, res) => res.json(await websites.reach(req.ctx.tenant.id, req.valid.query.days)));
  r.get('/tenants/:tenantId/websites/:site', ...read, validate({ params: SiteParams, query: Q }), async (req, res) => res.json(await websites.site(req.ctx.tenant.id, req.valid.params.site, req.valid.query.days)));
  return r;
}

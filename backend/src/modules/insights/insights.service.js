// AI features, batch 1 (D60): ask-your-data assistant, incident explainer, policy "says vs does" with TL;DR and red
// flags, AI-worded breach notice template, weekly digest, fix-first list.
//
// Rules kept throughout:
// - Numbers, rankings, affected people and which records exist are computed deterministically here. The LLM only
//   chooses among fixed read-only lookups and writes wording about data it was given.
// - Anything the LLM returns is validated: ids, indexes and source keys must exist in what we sent; text is length-capped.
// - Seed customers' names, emails, phones and addresses are never sent to the LLM (ids and field names only).
// - Output is labelled advisory; nothing here changes incidents, deletions or notices by itself.
import { createHash } from 'node:crypto';
import { withTenant } from '../../db/context.js';
import { AppError, notFound } from '../../utils/errors.js';
import { arr, enm, int, obj, str } from '../../services/llm.js';

const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const cap = (s, n) => String(s ?? '').slice(0, n);
const DAY = 86400_000;

export function createInsightsService({ pool, llm, websites, incidents, trace, ai, network }) {
  // ── deterministic data access (read-only, tenant-scoped, no personal values of seed customers) ──
  const slimSite = (s) => ({ site: s.page_site, safety: s.safety ? { score: s.safety.score, level: s.safety.level, reasons: s.safety.deductions.map((d) => d.reason).slice(0, 6) } : null,
    tracker_domains: s.tracker_domains, third_party_domains: s.third_party_domains, tracker_companies: s.tracker_entities, personal_data_entered: s.form_kinds });

  const TOOLS = {
    websites_overview: { arg: 'none', about: 'all websites visited in the last 30 days: safety, trackers, companies, personal data entered',
      run: async (ctx) => { const w = await websites.summary(ctx.tenant.id, 30); return { link: '/websites', data: { totals: w.totals, categories: w.categories, personal_data_kinds: w.forms, sites: w.sites.slice(0, 40).map(slimSite) } }; } },
    website_detail: { arg: 'a site such as example.com', about: 'one website: every company it connected to and what you entered there',
      run: async (ctx, a) => {
        const site = String(a).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
        if (!/^[a-z0-9.-]{3,253}$/.test(site)) return { link: '/websites', data: { error: 'not a site name' } };
        const d = await websites.site(ctx.tenant.id, site, 30);
        return { link: `/websites/${encodeURIComponent(site)}`, data: { site, safety: d.safety, forms: d.forms.map((f) => ({ sent_to: f.action_site, kinds: f.kinds, secure: f.secure, trackers_on_page: f.trackers_present })),
          destinations: d.destinations.slice(0, 40).map((x) => ({ domain: x.request_site, third_party: x.third_party, tracker: x.tracker_category, company: x.tracker_entity, requests: x.requests })) } };
      } },
    tracker_companies: { arg: 'none', about: 'which tracking companies saw you, on how many sites',
      run: async (ctx) => {
        const w = await websites.summary(ctx.tenant.id, 30); const m = new Map();
        for (const s of w.sites) for (const e of s.tracker_entities ?? []) m.set(e, [...(m.get(e) ?? []), s.page_site]);
        return { link: '/websites', data: { companies: [...m].map(([company, sites]) => ({ company, sites_count: sites.length, sites })).sort((a, b) => b.sites_count - a.sites_count) } };
      } },
    incidents: { arg: 'none', about: 'security incidents in the seed shop (suspicious reads and exports), with status',
      run: async (ctx) => ({ link: '/incidents', data: (await incidents.list(ctx.tenant.id, { limit: 30 })).map((i) => ({ id: i.id, title: i.title, status: i.status, severity: i.severity, actor: i.actor_id, actor_verified: i.actor_verified, records: i.record_count, affected_people: i.affected_subjects, last_seen: i.last_seen })) }) },
    seed_customer: { arg: 'a seed customer id such as user_402', about: 'one seed shop customer: where their data is stored, who accessed it, incidents',
      run: async (ctx, a) => {
        const ref = String(a).trim();
        if (!/^user_\d{1,6}$/.test(ref)) return { link: '/lineage', data: { error: 'customer ids look like user_402' } };
        const t = await trace.trace(ctx, ref);
        return { link: '/lineage', data: { customer: ref, deleted: Boolean(t.erased_at), stored_in: t.stored.filter((s) => s.found).map((s) => ({ place: s.name, records: s.found, fields: s.fields })),
          copied: t.flows.map((f) => `${f.from} -> ${f.to} (${f.relation})`), accessed_by: t.accesses.map((x) => ({ who: x.actor_id, verified: x.actor_verified, what: x.type, times: x.times, last: x.last_seen })),
          incidents: t.incidents.map((i) => ({ title: i.title, status: i.status, fields: i.fields })), notices: t.messages.length, requests: t.requests.map((r) => r.status) } };
      } },
    desktop_apps: { arg: 'none', about: 'programs on this PC and where they connected (desktop app)',
      run: async (ctx) => { const n = await network.summary(ctx.tenant.id, 7); return { link: '/devices', data: { totals: n.totals, processes: n.processes.slice(0, 25), destinations: n.destinations.slice(0, 30) } }; } },
    privacy_policies: { arg: 'none', about: 'privacy policies analysed so far and what they cover',
      run: async (ctx) => ({ link: '/policies', data: (await ai.listPolicies(ctx)).map((p) => ({ id: p.id, site: p.site, method: p.method, topics_found: p.categories_found, trackers_not_named: p.observed_not_named })) }) },
    unusual_activity: { arg: 'none', about: 'latest unusual-activity ranking of seed shop staff',
      run: async (ctx) => { const a = await ai.latestAnomaly(ctx); return { link: '/ai', data: a ? { run_at: a.created_at, status: a.status, top: (a.results ?? []).slice(0, 10).map((r) => ({ actor: r.actor_id, day: r.day, score: r.score, flagged: r.flagged, features: r.features })) } : { note: 'not run yet' } }; } },
  };
  const TOOL_NAMES = Object.keys(TOOLS);

  // ── 1. Ask your data ──
  async function ask(ctx, question) {
    const plan = await llm.json({
      schemaName: 'plan', maxTokens: 400,
      system: 'You route a user\'s question about their own privacy data to at most two lookups. Pick the lookups that contain the answer. '
        + 'For lookups that take an argument, give it exactly (for example example.com or user_402); otherwise give an empty string. If none fits, return no lookups.',
      data: { question: cap(question, 500), lookups: Object.fromEntries(TOOL_NAMES.map((k) => [k, `${TOOLS[k].about}; argument: ${TOOLS[k].arg}`])) },
      schema: obj({ lookups: arr(obj({ name: enm(TOOL_NAMES), argument: str })) }),
    });
    const calls = (plan.lookups ?? []).filter((l) => TOOLS[l.name]).slice(0, 2);
    const sources = [];
    for (const [i, l] of calls.entries()) {
      try {
        const r = await TOOLS[l.name].run(ctx, l.argument ?? '');
        sources.push({ key: `S${i + 1}`, lookup: l.name, argument: TOOLS[l.name].arg === 'none' ? null : cap(l.argument, 100), link: r.link, data: r.data });
      } catch (err) {
        sources.push({ key: `S${i + 1}`, lookup: l.name, argument: cap(l.argument, 100), link: null, data: { error: err.status === 404 ? 'not found' : 'lookup failed' } });
      }
    }
    if (!sources.length) return { answer: 'I could not match that question to your data. Try asking about websites, trackers, incidents, a seed customer (user_402), your desktop apps or privacy policies.', sources: [], lookups: [], model: llm.model, advisory: true };
    const payload = JSON.stringify(sources.map(({ key, lookup, data }) => ({ key, lookup, data })));
    const out = await llm.json({
      schemaName: 'answer', maxTokens: 900,
      system: 'Answer the user\'s question in plain, friendly English using only the lookup results. Be concrete: name sites, companies, counts. '
        + 'Keep it under 120 words. Cite the keys (S1, S2) you used. If the data does not answer the question, say what is missing.',
      data: { question: cap(question, 500), results: JSON.parse(payload.length > 24_000 ? payload.slice(0, 24_000).replace(/,[^,]*$/, '') + ']' : payload) },
      schema: obj({ answer: str, cited: arr(str) }),
    }).catch((err) => { if (err instanceof SyntaxError) return { answer: 'The data was too large to summarise; open the linked pages.', cited: [] }; throw err; });
    const keys = new Set(sources.map((s) => s.key));
    return {
      answer: cap(out.answer, 1500), model: llm.model, advisory: true,
      sources: sources.filter((s) => (out.cited ?? []).includes(s.key) || sources.length === 1).map(({ key, lookup, argument, link }) => ({ key, lookup, argument, link })),
      lookups: calls.map((c) => c.name), cited_valid: (out.cited ?? []).every((k) => keys.has(k)),
    };
  }

  async function stored(c, tenantId, kind, ref) {
    return (await c.query('SELECT content, model, input_sha256, created_at FROM ai_notes WHERE tenant_id = $1 AND kind = $2 AND ref = $3 ORDER BY created_at DESC LIMIT 1', [tenantId, kind, ref])).rows[0] ?? null;
  }
  async function save(ctx, kind, ref, content, input) {
    return withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
      'INSERT INTO ai_notes (tenant_id, kind, ref, content, model, input_sha256, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING content, model, input_sha256, created_at',
      [ctx.tenant.id, kind, ref, content, llm.model, sha(input), ctx.user.id])).rows[0]);
  }
  const latest = (ctx, kind, ref) => withTenant(pool, ctx.tenant.id, (c) => stored(c, ctx.tenant.id, kind, ref));

  // ── 2. Incident explainer ──
  async function explainIncident(ctx, id) {
    const d = await incidents.detail(ctx.tenant.id, id);
    const input = {
      title: d.title, status: d.status, severity: d.severity, rule: d.rule, rule_confidence: d.confidence, detection_reason: d.detection_reason,
      actor: d.actor_id, actor_verified: d.actor_verified, resource: d.resource, records_accessed: d.record_count, events: d.event_count,
      first_seen: d.first_seen, last_seen: d.last_seen, affected_people: d.affected.subjects, fields_involved: d.affected.by_field,
      evidence: d.evidence.slice(0, 15).map((e) => ({ type: e.summary.type, rows: e.summary.rows, columns: e.summary.columns, at: e.summary.occurred_at })),
      history: d.history.map((h) => ({ to: h.to_status, note: cap(h.note, 300) })),
    };
    const out = await llm.json({
      schemaName: 'incident', maxTokens: 900,
      system: 'Explain this security incident to a non-technical shop owner. It may be suspicious activity, not a confirmed breach: say which, based on the status. '
        + 'Give a short summary, why it matters (which personal fields and how many people), what is still unknown, and 3 to 5 concrete next steps a person should take. '
        + 'Never say a breach is confirmed unless status is CONFIRMED, CONTAINMENT or RESOLVED after confirmation. Never recommend notifying people before confirmation.',
      data: input,
      schema: obj({ summary: str, why_it_matters: str, unknowns: arr(str), next_steps: arr(str) }),
    });
    const content = { summary: cap(out.summary, 800), why_it_matters: cap(out.why_it_matters, 600), unknowns: (out.unknowns ?? []).slice(0, 5).map((x) => cap(x, 200)), next_steps: (out.next_steps ?? []).slice(0, 6).map((x) => cap(x, 220)), status_when_written: d.status };
    return { ...(await save(ctx, 'incident_explainer', id, content, input)), advisory: true };
  }

  // ── 3 + 4. Policy says vs does, TL;DR, red flags ──
  async function policyInsights(ctx, id) {
    const p = await ai.getPolicy(ctx, id);
    const excerpts = [];
    for (const [cat, claims] of Object.entries(p.report.claims ?? {})) for (const cl of claims) excerpts.push({ i: excerpts.length, topic: cat, text: cap(cl.excerpt, 400) });
    const observed = await withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
      `SELECT tracker_entity AS company, max(tracker_category) AS category, count(DISTINCT request_site)::int AS domains FROM website_connections
       WHERE tenant_id = $1 AND page_site = $2 AND tracker_entity IS NOT NULL GROUP BY 1 ORDER BY 1`, [ctx.tenant.id, p.site])).rows);
    const input = { site: p.site, topics_missing: p.report.categories_missing, companies_named_in_policy: p.report.named_third_parties, retention_periods: p.report.retention_periods,
      excerpts: excerpts.slice(0, 45), trackers_observed_on_site: observed };
    const out = await llm.json({
      schemaName: 'policy', maxTokens: 1400,
      system: 'You review a website privacy policy for an ordinary user. Use only the numbered excerpts and the observed trackers. '
        + 'Write a TL;DR of 3 to 5 short bullets. List red flags (for example broad sharing, selling, long or vague retention, no way to delete, no way to withdraw consent), each pointing to the excerpt index that shows it, or -1 if the flag is that something is missing. '
        + 'List contradictions between what the policy says and the trackers observed on the site (for example the policy says it does not share data but advertising trackers were seen), each with the excerpt index (or -1) and the company observed. '
        + 'Observed trackers prove a connection was made, not that personal data was sent; word contradictions as "worth checking", not as proof.',
      data: input,
      schema: obj({ tldr: arr(str), red_flags: arr(obj({ flag: str, excerpt: int })), contradictions: arr(obj({ says: str, observed: str, excerpt: int })) }),
    });
    const ex = (i) => (Number.isInteger(i) && i >= 0 && i < excerpts.length ? excerpts[i].text : null);
    const companies = new Set(observed.map((o) => o.company));
    const content = {
      tldr: (out.tldr ?? []).slice(0, 5).map((x) => cap(x, 220)),
      red_flags: (out.red_flags ?? []).slice(0, 8).map((f) => ({ flag: cap(f.flag, 220), excerpt: ex(f.excerpt) })),
      // A contradiction must name a company that was really observed on this site.
      contradictions: (out.contradictions ?? []).filter((c) => [...companies].some((co) => String(c.observed).includes(co))).slice(0, 8)
        .map((c) => ({ says: cap(c.says, 260), observed: cap(c.observed, 200), excerpt: ex(c.excerpt) })),
      observed_trackers: observed, basis: 'policy excerpts vs connections seen by your browser (evidence level 1)',
    };
    return { ...(await save(ctx, 'policy_insights', id, content, input)), advisory: true };
  }

  // ── 5. AI-worded breach notice template (filled per person deterministically by the portal service) ──
  async function noticeTemplate(incident) {
    const out = await llm.json({
      schemaName: 'notice', maxTokens: 900,
      system: 'Write a short, calm, plain-language email from a small online shop to a customer whose data was involved in a confirmed incident. '
        + 'It must cover: what happened, when, what data of theirs was involved, the likely impact, what the shop has done, what they can do, and how to contact the shop (reply in the customer panel). '
        + 'Use the exact placeholders {{fields}} for their data and {{when}} for the time; do not invent other details, names, phone numbers or links. Under 170 words.',
      data: { title: incident.title, detection_reason: incident.detection_reason, status: incident.status, records: incident.record_count },
      schema: obj({ subject_line: str, body: str }),
    });
    const body = cap(out.body, 3000);
    if (!body.includes('{{fields}}') || !body.includes('{{when}}') || /https?:\/\//i.test(body)) return null; // fall back to the fixed wording
    return { subject_line: cap(out.subject_line, 140), body };
  }

  // ── 6. Weekly digest ──
  async function digestFacts(ctx) {
    const t = ctx.tenant.id;
    return withTenant(pool, t, async (c) => {
      const q = async (sql) => (await c.query(sql, [t])).rows;
      const [cur] = await q(`SELECT count(DISTINCT page_site)::int AS sites, count(DISTINCT tracker_entity)::int AS tracker_companies, COALESCE(sum(count) FILTER (WHERE tracker_category IS NOT NULL),0)::int AS tracker_requests FROM website_connections WHERE tenant_id = $1 AND day > current_date - 7`);
      const [prev] = await q(`SELECT count(DISTINCT page_site)::int AS sites, count(DISTINCT tracker_entity)::int AS tracker_companies, COALESCE(sum(count) FILTER (WHERE tracker_category IS NOT NULL),0)::int AS tracker_requests FROM website_connections WHERE tenant_id = $1 AND day > current_date - 14 AND day <= current_date - 7`);
      const newSites = (await q(`SELECT page_site FROM website_connections WHERE tenant_id = $1 GROUP BY page_site HAVING min(day) > current_date - 7 ORDER BY 1 LIMIT 20`)).map((r) => r.page_site);
      const newCompanies = (await q(`SELECT tracker_entity FROM website_connections WHERE tenant_id = $1 AND tracker_entity IS NOT NULL GROUP BY 1 HAVING min(day) > current_date - 7 ORDER BY 1 LIMIT 20`)).map((r) => r.tracker_entity);
      const forms = await q(`SELECT k AS kind, count(DISTINCT page_site)::int AS sites FROM form_submissions, unnest(kinds) k WHERE tenant_id = $1 AND day > current_date - 7 GROUP BY 1 ORDER BY 2 DESC`);
      const inc = await q(`SELECT status, severity, count(*)::int AS n FROM incidents WHERE tenant_id = $1 AND last_seen > now() - interval '7 days' GROUP BY 1, 2`);
      const events = await q(`SELECT type, count(*)::int AS n FROM ingested_events WHERE tenant_id = $1 AND occurred_at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC`);
      const requests = await q(`SELECT status, count(*)::int AS n FROM subject_requests WHERE tenant_id = $1 AND created_at > now() - interval '7 days' GROUP BY 1`);
      const w = await websites.summary(t, 7);
      const risky = w.sites.filter((s) => s.safety?.level === 'risky').map((s) => ({ site: s.page_site, score: s.safety.score }));
      return { period: { from: new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) }, this_week: cur, last_week: prev, new_sites: newSites, new_tracker_companies: newCompanies, risky_sites: risky, personal_data_entered: forms, incidents: inc, shop_events: events, customer_requests: requests };
    });
  }
  async function digest(ctx) {
    const facts = await digestFacts(ctx);
    const out = await llm.json({
      schemaName: 'digest', maxTokens: 1000,
      system: 'Write a weekly privacy digest for the owner from these facts. A one-line headline, then 2 or 3 short paragraphs comparing this week with last week, '
        + 'then 3 to 5 highlights (each one sentence). Mention numbers exactly as given. Do not add facts.',
      data: facts,
      schema: obj({ headline: str, paragraphs: arr(str), highlights: arr(str) }),
    });
    const content = { headline: cap(out.headline, 160), paragraphs: (out.paragraphs ?? []).slice(0, 4).map((p) => cap(p, 700)), highlights: (out.highlights ?? []).slice(0, 6).map((h) => cap(h, 220)), facts };
    return { ...(await save(ctx, 'digest', facts.period.to, content, facts)), advisory: true };
  }
  const latestDigest = (ctx) => withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
    "SELECT content, model, created_at FROM ai_notes WHERE tenant_id = $1 AND kind = 'digest' ORDER BY created_at DESC LIMIT 1", [ctx.tenant.id])).rows[0] ?? null);

  // ── 7. Fix-first list (deterministic ranking; optional AI tips) ──
  async function fixFirst(ctx, { explain = false } = {}) {
    const t = ctx.tenant.id; const items = [];
    const w = await websites.summary(t, 30);
    for (const s of w.sites) {
      if (s.safety?.level === 'risky') items.push({ id: `site:${s.page_site}`, kind: 'risky_site', priority: 100 - s.safety.score, title: `${s.page_site} is risky (${s.safety.score}/100)`, why: s.safety.deductions.slice(0, 3).map((d) => d.reason).join('; '), action: 'Avoid entering personal data there, or block its trackers.', link: `/websites/${encodeURIComponent(s.page_site)}` });
      const trk = s.tracker_entities ?? [];
      if (s.form_kinds?.length && trk.length) items.push({ id: `form:${s.page_site}`, kind: 'data_near_trackers', priority: 72 + Math.min(10, trk.length), title: `You entered ${s.form_kinds.join(', ')} on ${s.page_site}`, why: `${trk.length} tracking compan${trk.length > 1 ? 'ies were' : 'y was'} on that page (${trk.slice(0, 3).join(', ')}). They may have seen it (inferred).`, action: 'Check the site\'s privacy policy and opt out of tracking.', link: `/websites/${encodeURIComponent(s.page_site)}` });
    }
    await withTenant(pool, t, async (c) => {
      for (const i of (await c.query("SELECT id, title, severity, status, (SELECT count(*)::int FROM incident_affected_subjects a WHERE a.incident_id = incidents.id) AS people FROM incidents WHERE tenant_id = $1 AND status IN ('DETECTED','TRIAGE','INVESTIGATING','CONFIRMED','CONTAINMENT')", [t])).rows) {
        items.push({ id: `incident:${i.id}`, kind: 'incident', priority: { high: 92, medium: 74, low: 55 }[i.severity] + (i.status === 'CONFIRMED' ? 5 : 0), title: i.title, why: `${i.status.toLowerCase()} · ${i.people} people may be affected`, action: i.status === 'CONFIRMED' ? 'Contain it and tell the affected people.' : 'Review the evidence and confirm or dismiss it.', link: `/incidents/${i.id}` });
      }
      for (const r of (await c.query("SELECT r.id, s.external_ref, r.due_at FROM subject_requests r JOIN data_subjects s ON s.id = r.subject_id WHERE r.tenant_id = $1 AND r.status = 'pending'", [t])).rows) {
        const days = Math.ceil((new Date(r.due_at) - Date.now()) / DAY);
        items.push({ id: `request:${r.id}`, kind: 'customer_request', priority: days < 0 ? 98 : 78 + Math.max(0, 10 - Math.floor(days / 9)), title: `${r.external_ref} asked to delete their data`, why: days < 0 ? `Overdue by ${-days} days` : `Due in ${days} days`, action: 'Approve or reject it in Seed Data.', link: '/seed' });
      }
      for (const p of (await c.query("SELECT DISTINCT ON (site) id, site, jsonb_array_length(comparison->'observed_not_named') AS unnamed, report->'categories_missing' AS missing FROM policy_reports WHERE tenant_id = $1 ORDER BY site, created_at DESC", [t])).rows) {
        if (p.unnamed > 0) items.push({ id: `policy:${p.id}`, kind: 'policy_gap', priority: 50 + Math.min(15, p.unnamed * 3), title: `${p.site}'s policy does not name ${p.unnamed} tracker compan${p.unnamed > 1 ? 'ies' : 'y'} seen on the site`, why: 'Observed connections vs companies named in the policy.', action: 'Read the policy insights and consider opting out.', link: `/policies/${p.id}` });
      }
    });
    items.sort((a, b) => b.priority - a.priority);
    const top = items.slice(0, 12);
    let tips = null;
    if (explain && top.length && llm.enabled) {
      const out = await llm.json({
        schemaName: 'tips', maxTokens: 900,
        system: 'For each item, give one practical, specific tip (max 25 words) a non-expert can do today. Use the item ids given.',
        data: top.map(({ id, title, why, action }) => ({ id, title, why, action })),
        schema: obj({ tips: arr(obj({ id: str, tip: str })) }),
      });
      const ids = new Set(top.map((i) => i.id));
      tips = Object.fromEntries((out.tips ?? []).filter((x) => ids.has(x.id)).map((x) => [x.id, cap(x.tip, 200)]));
    }
    return { ranking: 'deterministic (D60): risk-weighted, not AI', items: top.map((i) => ({ ...i, tip: tips?.[i.id] ?? null })), total: items.length, model: tips ? llm.model : null };
  }

  function status() { return { enabled: llm.enabled, provider: llm.provider, model: llm.model }; }

  return { ask, explainIncident, policyInsights, noticeTemplate, digest, latestDigest, fixFirst, latest, status, TOOL_NAMES, _digestFacts: digestFacts };
}

export function requireLlm(llm) { if (!llm.enabled) throw new AppError(503, 'llm_not_configured', 'The AI is not set up: add LLM_API_KEY to .env'); }
export { notFound };

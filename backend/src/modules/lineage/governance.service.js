// Seed-shop governance (D62): retention scanner (18), staff behaviour baseline (20), data minimisation report (21).
// All deterministic and read-only over the seed's storage and its ingested telemetry.
import { withTenant } from '../../db/context.js';
import { SEED_ASSETS } from '../../adapters/seed/manifest.js';
import { seedNotRegistered } from './lineage.service.js';

const DAY = 86400_000;
// Personal-data "families" and the column names each family appears under across the seed's storage.
const FAMILIES = {
  name: ['name'], email: ['email'], phone: ['phone', 'ship_phone', 'phone_hash_hint (plaintext phone)'], address: ['address', 'ship_address'],
  dob: ['dob'], city: ['city'], pincode: ['pincode'], 'ticket text': ['message', 'ticket text'], 'marketing segment': ['segment'], cart: ['cart'],
};
const NEEDED_FOR_SERVICE = new Set(['sqlite.users', 'sqlite.orders', 'sqlite.tickets']);

export function createGovernanceService({ pool, lineage }) {
  async function requireSeed(tenantId) {
    await withTenant(pool, tenantId, async (c) => { if (!(await lineage.integrationFor(c, tenantId))) throw seedNotRegistered(); });
  }
  const settings = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query('SELECT retention_days, alerts_off FROM tenant_settings WHERE tenant_id = $1', [tenantId])).rows[0] ?? { retention_days: 730, alerts_off: [] });

  // 18: customers whose last activity is older than the retention period.
  async function retention(ctx, { days } = {}) {
    await requireSeed(ctx.tenant.id);
    const limit = days ?? (await settings(ctx.tenant.id)).retention_days;
    const now = Date.now();
    const people = lineage.adapter().activity().filter((p) => !p.erased).map((p) => {
      const last = [p.created_at, p.last_order, p.last_ticket].filter(Boolean).sort().pop();
      return { ...p, last_activity: last, inactive_days: Math.floor((now - Date.parse(last)) / DAY) };
    });
    const due = people.filter((p) => p.inactive_days > limit).sort((a, b) => b.inactive_days - a.inactive_days);
    const buckets = [180, 365, 730, 1095].map((d) => ({ days: d, customers: people.filter((p) => p.inactive_days > d).length }));
    const pending = await withTenant(pool, ctx.tenant.id, async (c) => new Set((await c.query(
      "SELECT s.external_ref FROM subject_requests r JOIN data_subjects s ON s.id = r.subject_id WHERE r.tenant_id = $1 AND r.status = 'pending'", [ctx.tenant.id])).rows.map((r) => r.external_ref)));
    return {
      retention_days: limit, customers: people.length, due: due.length, buckets,
      people: due.slice(0, 200).map(({ id, last_activity, inactive_days, orders }) => ({ id, last_activity, inactive_days, orders, deletion_requested: pending.has(id) })),
      basis: 'Last activity = latest of account creation, last order and last support ticket in the seed database.',
      action: 'Review, then delete from Seed Data. Nothing is deleted automatically.',
    };
  }

  // 20: per-staff baseline of daily records touched; flags today's volume far above the usual.
  async function staffBaseline(ctx) {
    return withTenant(pool, ctx.tenant.id, async (c) => {
      const rows = (await c.query(
        `SELECT actor_id, bool_and(actor_verified) AS verified, (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
                sum(CASE WHEN payload->>'rows' ~ '^[0-9]+$' THEN (payload->>'rows')::int ELSE 1 END)::int AS records, count(*)::int AS events
         FROM ingested_events WHERE tenant_id = $1 AND actor_type = 'staff' AND occurred_at > now() - interval '31 days' GROUP BY 1, 3`, [ctx.tenant.id])).rows;
      return analyseBaseline(rows, new Date());
    });
  }

  // 21: where each kind of personal data is kept, and whether the shop's own telemetry shows it being read.
  async function minimisation(ctx) {
    await requireSeed(ctx.tenant.id);
    const reads = await withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
      `SELECT col, count(*)::int AS n, max(occurred_at) AS last FROM ingested_events, jsonb_array_elements_text(CASE WHEN jsonb_typeof(payload->'columns') = 'array' THEN payload->'columns' ELSE '[]' END) col
       WHERE tenant_id = $1 GROUP BY col`, [ctx.tenant.id])).rows);
    const readBy = new Map(reads.map((r) => [r.col, r]));
    const families = Object.entries(FAMILIES).map(([family, cols]) => {
      const places = SEED_ASSETS.filter((a) => a.personal_fields.some((f) => cols.includes(f))).map((a) => ({ key: a.key, name: a.name, storage_type: a.storage_type, needed: NEEDED_FOR_SERVICE.has(a.key) }));
      const r = cols.map((col) => readBy.get(col)).filter(Boolean);
      const readTimes = r.reduce((s, x) => s + x.n, 0);
      const extra = places.filter((p) => !p.needed);
      return {
        family, places, copies: places.length, extra_copies: extra.length, read_times: readTimes, last_read: r.map((x) => x.last).sort().pop() ?? null,
        suggestion: !places.length ? null : readTimes === 0 ? 'Stored but never read in the shop\'s recorded activity: consider not collecting it.'
          : extra.length ? `Read by the app, but also copied to ${extra.map((p) => p.name).join(', ')}: remove or mask those copies.` : 'Kept only where the app uses it.',
      };
    }).filter((f) => f.places.length).sort((a, b) => (b.read_times === 0) - (a.read_times === 0) || b.extra_copies - a.extra_copies);
    return { families, basis: 'Places from the verified storage registry; reads from the shop\'s telemetry (columns listed in its events). Telemetry only covers what the shop reports, so "never read" is inferred.' };
  }

  return { retention, staffBaseline, minimisation, settings };
}

// Pure: rows [{actor_id, verified, day, records, events}] -> per-actor baseline and today's spike flag.
// A spike: today >= 50 records, >= 3x the usual daily mean, and above mean + 3 standard deviations.
export function analyseBaseline(rows, now) {
  const today = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST day
  const by = new Map();
  for (const r of rows) {
    const d = typeof r.day === 'string' ? r.day.slice(0, 10) : new Date(r.day.getTime() - r.day.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const a = by.get(r.actor_id) ?? { actor_id: r.actor_id, verified: r.verified, days: [], today: 0 };
    if (d === today) a.today += r.records; else a.days.push(r.records);
    by.set(r.actor_id, a);
  }
  const actors = [...by.values()].map((a) => {
    const n = a.days.length;
    const mean = n ? a.days.reduce((s, x) => s + x, 0) / n : 0;
    const sd = n > 1 ? Math.sqrt(a.days.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
    const spike = a.today >= 50 && a.today >= 3 * Math.max(mean, 1) && a.today > mean + 3 * sd;
    return { actor_id: a.actor_id, actor_verified: a.verified, active_days: n, usual_per_day: Math.round(mean * 10) / 10, spread: Math.round(sd * 10) / 10, today: a.today,
      times_usual: mean ? Math.round((a.today / mean) * 10) / 10 : null, spike, basis: n < 3 ? 'little history: baseline is rough' : null };
  }).sort((x, y) => Number(y.spike) - Number(x.spike) || y.today - x.today);
  return { today, actors, rule: 'today >= 50 records AND >= 3x usual daily mean AND > mean + 3 standard deviations (last 30 days, IST days)' };
}

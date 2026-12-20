// Leak "blast radius" simulator and sensitive-data finder for the seed app (D61). Read-only.
// The scenario is simulated (nothing leaked); the counts are computed from the seed's real storage.
import { withTenant } from '../../db/context.js';
import { SEED_ASSETS, SEED_LINEAGE } from '../../adapters/seed/manifest.js';
import { KINDS } from '../../adapters/seed/scanners.js';
import { notFound } from '../../utils/errors.js';
import { seedNotRegistered } from './lineage.service.js';

const ASSET = Object.fromEntries(SEED_ASSETS.map((a) => [a.key, a]));
const FIX = {
  'sqlite.tickets': 'Mask contact details customers type into tickets, or move them to structured fields.',
  'log.app': 'Stop logging names, phones, emails and addresses; log the order or user id only.',
  'log.access': 'Keep, but set a retention period for access logs.',
  'json.analytics': 'Hash or drop the phone number before writing analytics events.',
};
const SEVERITY_RANK = { high: 3, medium: 2, low: 1 };

export function createExposureService({ pool, lineage }) {
  async function requireSeed(tenantId) {
    await withTenant(pool, tenantId, async (c) => { if (!(await lineage.integrationFor(c, tenantId))) throw seedNotRegistered(); });
  }

  async function blastRadius(ctx, keys) {
    await requireSeed(ctx.tenant.id);
    const a = lineage.adapter();
    const unknown = keys.filter((k) => !ASSET[k]);
    if (unknown.length) throw notFound(`Unknown storage place: ${unknown.join(', ')}`);
    const per = keys.map((k) => a.exposure(k));
    const all = new Set(per.flatMap((p) => p.people_refs));
    const fields = {};
    for (const p of per) for (const [f, n] of Object.entries(p.fields)) fields[f] = (fields[f] ?? 0) + n;
    const erased = await withTenant(pool, ctx.tenant.id, async (c) => (await c.query(
      'SELECT external_ref FROM data_subjects WHERE tenant_id = $1 AND erased_at IS NOT NULL', [ctx.tenant.id])).rows.map((r) => r.external_ref));
    const stillHere = erased.filter((r) => all.has(r));
    // Where this data was copied from or to, by the verified lineage edges.
    const related = SEED_LINEAGE.filter(([f, t]) => keys.includes(f) || keys.includes(t)).map(([from, to, relation, evidence]) => ({ from, to, relation, evidence }));
    const total = a.people({ limit: 1 }).total;
    return {
      simulated: true, scenario: `If ${keys.map((k) => ASSET[k].name).join(' and ')} leaked`,
      people_exposed: all.size, of_customers: total, share: total ? Math.round((all.size / total) * 1000) / 10 : 0,
      records: per.reduce((s, p) => s + p.records, 0), unlinked_records: per.reduce((s, p) => s + p.unlinked_records, 0),
      fields: Object.entries(fields).map(([field, records]) => ({ field, records })).sort((x, y) => y.records - x.records),
      places: per.map((p) => ({ key: p.key, name: ASSET[p.key].name, storage_type: ASSET[p.key].storage_type, people: p.people, records: p.records, fields: p.fields })),
      deleted_but_still_here: stillHere.length, deleted_sample: stillHere.slice(0, 10),
      sample_people: [...all].sort().slice(0, 12), related,
      basis: 'People counted by subject id, or by exact email or phone linked to the users table. Pattern matches in free text are counted as fields.',
    };
  }

  async function sensitive(ctx) {
    await requireSeed(ctx.tenant.id);
    const hits = lineage.adapter().sensitiveScan();
    const groups = new Map();
    for (const h of hits) {
      const k = `${h.key}|${h.kind}`;
      const g = groups.get(k) ?? { key: h.key, place: ASSET[h.key].name, kind: h.kind, label: KINDS[h.kind].label, severity: KINDS[h.kind].severity, count: 0, examples: [], note: h.note ?? null, fix: FIX[h.key] ?? null };
      g.count += 1;
      if (g.examples.length < 3) g.examples.push({ where: h.where, sample: h.sample });
      groups.set(k, g);
    }
    const findings = [...groups.values()].sort((x, y) => SEVERITY_RANK[y.severity] - SEVERITY_RANK[x.severity] || y.count - x.count);
    const checked = Object.keys(KINDS).filter((k) => !findings.some((f) => f.kind === k));
    return { method: 'pattern match with checksums (Luhn, Verhoeff); values masked', places_scanned: ['sqlite.tickets', 'log.app', 'log.access', 'json.analytics'].map((k) => ASSET[k].name),
      total: hits.length, findings, kinds_not_found: checked.map((k) => KINDS[k].label) };
  }

  return { blastRadius, sensitive };
}

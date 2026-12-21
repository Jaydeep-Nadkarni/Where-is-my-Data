// Signed evidence reports (D62, feature 24). The report content is built from the database by deterministic
// code, hashed, Ed25519-signed with the audit key and stored. The PDF is rendered from the stored content and
// prints its hash, signature and key id, so anyone can check it with GET .../reports/:id/verify.
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';
import { canonicalJson } from '../audit/chain.js';
import { notFound } from '../../utils/errors.js';

export const REPORT_DOMAIN = 'wimd-doc-evidence-report-v1';
const iso = (d) => (d ? new Date(d).toISOString() : null);

export function createReportsService({ pool, audit, signer, incidents, trace }) {
  async function build(ctx, kind, ref) {
    if (kind === 'incident') {
      const i = await incidents.detail(ctx.tenant.id, ref);
      return {
        format: 'wimd-evidence-report-v1', kind, ref, generated_at: new Date().toISOString(), tenant_id: ctx.tenant.id,
        title: `Incident evidence: ${i.title}`,
        status_note: i.status === 'CONFIRMED' ? 'Confirmed by a human reviewer.' : `Status ${i.status}: suspicious activity, not a confirmed breach.`,
        sections: [
          { heading: 'Summary', rows: [['Status', i.status], ['Severity', i.severity], ['Detection rule', i.rule], ['Reason', i.detection_reason], ['Confidence', String(i.confidence)], ['First seen', iso(i.first_seen)], ['Last seen', iso(i.last_seen)]] },
          { heading: 'Affected people', rows: [['People', String(i.affected.subjects)], ['Fields', i.affected.fields.join(', ') || 'none recorded']] },
          { heading: 'Evidence events', rows: i.evidence.map((e) => [iso(e.added_at), typeof e.summary === 'string' ? e.summary : JSON.stringify(e.summary)]) },
          { heading: 'Investigation history', rows: i.history.map((h) => [iso(h.at), `${h.from_status ?? 'start'} -> ${h.to_status} by ${h.actor_type}${h.note ? `: ${h.note}` : ''}`]) },
        ],
      };
    }
    const t = await trace.trace(ctx, ref);
    return {
      format: 'wimd-evidence-report-v1', kind, ref, generated_at: new Date().toISOString(), tenant_id: ctx.tenant.id,
      title: `Where ${ref}'s data is`, status_note: t.erased_at ? `Deleted from the main database on ${iso(t.erased_at)}.` : 'Customer of the seed shop (synthetic data).',
      sections: [
        { heading: 'Stored in', rows: t.stored.filter((s) => s.found || s.uncertain).map((s) => [s.name, `${s.found} record(s)${s.uncertain ? `, ${s.uncertain} uncertain` : ''} · ${s.fields.join(', ')}`]) },
        { heading: 'Copied between', rows: t.flows.map((f) => [`${f.from} -> ${f.to}`, `${f.relation}: ${f.evidence}`]) },
        { heading: 'Who accessed it (reported by the shop)', rows: t.accesses.map((a) => [a.actor_id, `${a.type} x${a.times}, last ${iso(a.last_seen)}${a.actor_verified ? '' : ' (identity not verified)'}`]) },
        { heading: 'Incidents', rows: t.incidents.map((i) => [i.title, `${i.status} · fields ${(i.fields ?? []).join(', ')}`]) },
        { heading: 'Requests and deletions', rows: [...t.requests.map((r) => [iso(r.created_at), `${r.kind} request: ${r.status}`]), ...t.deletions.map((d) => [iso(d.created_at), `deletion ${d.status}`])] },
        { heading: 'How this was checked', rows: Object.entries(t.evidence) },
      ],
    };
  }

  async function create(ctx, kind, ref) {
    const content = await build(ctx, kind, ref);
    const sha256 = createHash('sha256').update(canonicalJson(content)).digest('hex');
    const signature = signer.signDocument(REPORT_DOMAIN, content);
    return withTenant(pool, ctx.tenant.id, async (c) => {
      const r = (await c.query(`INSERT INTO evidence_reports (tenant_id, kind, ref, content, sha256, signature, key_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING id, kind, ref, sha256, key_id, created_at`, [ctx.tenant.id, kind, ref, content, sha256, signature, signer.keyId, ctx.user.id])).rows[0];
      await audit.append(c, { tenantId: ctx.tenant.id, actor: { type: 'user', id: ctx.user.id }, action: 'report.created', target: { type: 'evidence_report', id: r.id }, details: { kind, ref, sha256 } });
      return r;
    });
  }

  const load = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    const r = (await c.query('SELECT * FROM evidence_reports WHERE tenant_id = $1 AND id = $2', [tenantId, id])).rows[0];
    if (!r) throw notFound('Report not found');
    return r;
  });

  const list = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    'SELECT id, kind, ref, content->>\'title\' AS title, sha256, key_id, created_at FROM evidence_reports WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100', [tenantId])).rows);

  async function verify(tenantId, id) {
    const r = await load(tenantId, id);
    const hashOk = createHash('sha256').update(canonicalJson(r.content)).digest('hex') === r.sha256;
    const keyOk = r.key_id === signer.keyId;
    const sigOk = keyOk && signer.verifyDocument(REPORT_DOMAIN, r.content, r.signature);
    return { id, valid: hashOk && sigOk, hash_ok: hashOk, signature_ok: sigOk, key_id: r.key_id, current_key_id: signer.keyId, public_key_pem: signer.publicKeyPem };
  }

  async function pdf(tenantId, id) {
    const r = await load(tenantId, id);
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: r.content.title, Producer: 'Where is my Data?' } });
    const chunks = []; doc.on('data', (b) => chunks.push(b));
    const done = new Promise((res) => doc.on('end', () => res(Buffer.concat(chunks))));
    doc.fontSize(9).fillColor('#666').text('Where is my Data? · Evidence report · synthetic demo data', { align: 'right' });
    doc.moveDown().fontSize(18).fillColor('#111').text(r.content.title);
    doc.moveDown(0.3).fontSize(10).fillColor('#444').text(`Generated ${r.content.generated_at} · Report ${r.id}`);
    doc.text(r.content.status_note);
    for (const s of r.content.sections) {
      doc.moveDown().fontSize(12).fillColor('#111').text(s.heading);
      doc.moveDown(0.2).fontSize(9).fillColor('#222');
      if (!s.rows.length) doc.fillColor('#888').text('Nothing recorded.');
      for (const [a, b] of s.rows) doc.fillColor('#555').text(`${a ?? ''}`, { continued: true }).fillColor('#222').text(`   ${b ?? ''}`);
    }
    doc.moveDown(1.5).fontSize(8).fillColor('#666')
      .text('This report lists what this app recorded and checked. It is not a legal finding and does not cover systems the app cannot see.')
      .moveDown(0.5).text(`SHA-256 of content: ${r.sha256}`).text(`Ed25519 signature (key ${r.key_id}): ${r.signature}`)
      .text(`Verify: GET /api/v1/tenants/${tenantId}/reports/${r.id}/verify`);
    doc.end();
    return { buffer: await done, filename: `wimd-report-${r.kind}-${r.id.slice(0, 8)}.pdf` };
  }

  return { create, list, verify, pdf };
}

const Body = z.object({ kind: z.enum(['incident', 'customer']), ref: z.string().min(1).max(200) }).strict()
  .refine((b) => (b.kind === 'incident' ? z.uuid().safeParse(b.ref).success : /^user_\d{1,6}$/.test(b.ref)), { message: 'ref must be an incident id or a seed customer id like user_402' });

export function reportsRoutes({ tenantsService, reports }) {
  const r = Router();
  const scope = [requireAuth(), tenantContext(tenantsService)];
  const Id = z.object({ tenantId: z.uuid(), id: z.uuid() });
  r.get('/tenants/:tenantId/reports', ...scope, requirePermission('incidents.read'), async (req, res) => res.json({ reports: await reports.list(req.ctx.tenant.id) }));
  r.post('/tenants/:tenantId/reports', ...scope, requirePermission('incidents.read'), requirePermission('lineage.read'), validate({ body: Body }), async (req, res) => {
    res.status(201).json(await reports.create(req.ctx, req.valid.body.kind, req.valid.body.ref));
  });
  r.get('/tenants/:tenantId/reports/:id/verify', ...scope, requirePermission('incidents.read'), validate({ params: Id }), async (req, res) => res.json(await reports.verify(req.ctx.tenant.id, req.valid.params.id)));
  r.get('/tenants/:tenantId/reports/:id/pdf', ...scope, requirePermission('incidents.read'), validate({ params: Id }), async (req, res) => {
    const { buffer, filename } = await reports.pdf(req.ctx.tenant.id, req.valid.params.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' }).send(buffer);
  });
  return r;
}

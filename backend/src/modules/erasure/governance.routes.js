// HTTP routes for the storage registry, lineage, discovery, erasure, legal hold and retention.
// Controllers only validate input and call services; all decisions live in the services.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { SubjectRef } from '../subjects/subjects.js';
import { IDENTITY_METHODS } from './erasure.service.js';

const T = z.object({ tenantId: z.uuid() });
const TS = T.extend({ subjectRef: SubjectRef });
const TR = T.extend({ requestId: z.uuid() });
const TSched = T.extend({ scheduleId: z.uuid() });
const Empty = z.object({}).strict();

const CreateErasure = z.object({ subject_ref: SubjectRef }).strict();
// retention_schedule is reserved for system-initiated requests.
const VerifyIdentity = z.object({
  method: z.enum(IDENTITY_METHODS.filter((m) => m !== 'retention_schedule')),
  note: z.string().trim().max(500).optional(),
}).strict();
const LegalHold = z.object({ hold: z.boolean(), reason: z.string().trim().min(1).max(500).optional() }).strict()
  .refine((b) => !b.hold || b.reason, { message: 'reason is required when placing a hold', path: ['reason'] });
const Schedule = z.object({
  subject_ref: SubjectRef, reason: z.string().trim().min(1).max(500),
  due_at: z.iso.datetime({ offset: true }), notice_days: z.number().int().min(0).max(365),
}).strict();
const Run = z.object({ as_of: z.iso.datetime({ offset: true }).optional() }).strict();

export function governanceRoutes({ tenantsService, lineage, erasure, retention }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];
  const t = (path) => `/tenants/:tenantId${path}`;

  // Storage registry and lineage
  r.post(t('/integrations/seed-app'), ...scoped, requirePermission('lineage.manage'), validate({ params: T, body: Empty }), async (req, res) => {
    const out = await lineage.registerSeed(req.ctx);
    res.status(out.created ? 201 : 200).json(out);
  });
  r.get(t('/assets'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => {
    res.json({ assets: await lineage.listAssets(req.ctx.tenant.id) });
  });
  r.get(t('/lineage'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => {
    res.json(await lineage.lineage(req.ctx.tenant.id));
  });
  r.post(t('/subjects/:subjectRef/discover'), ...scoped, requirePermission('lineage.read'), validate({ params: TS, body: Empty }), async (req, res) => {
    res.json(await lineage.discover(req.ctx, req.valid.params.subjectRef));
  });

  // Legal hold
  r.put(t('/subjects/:subjectRef/legal-hold'), ...scoped, requirePermission('erasure.manage'), validate({ params: TS, body: LegalHold }), async (req, res) => {
    res.json(await erasure.setLegalHold(req.ctx, req.valid.params.subjectRef, req.valid.body));
  });

  // Erasure workflow
  r.post(t('/erasure-requests'), ...scoped, requirePermission('erasure.manage'), validate({ params: T, body: CreateErasure }), async (req, res) => {
    res.status(201).json(await erasure.create(req.ctx, req.valid.body));
  });
  r.get(t('/erasure-requests'), ...scoped, requirePermission('erasure.read'),
    validate({ params: T, query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).strict() }), async (req, res) => {
      res.json({ requests: await erasure.list(req.ctx.tenant.id, req.valid.query) });
    });
  r.get(t('/erasure-requests/:requestId'), ...scoped, requirePermission('erasure.read'), validate({ params: TR }), async (req, res) => {
    res.json(await erasure.detail(req.ctx.tenant.id, req.valid.params.requestId));
  });
  r.post(t('/erasure-requests/:requestId/verify-identity'), ...scoped, requirePermission('erasure.manage'), validate({ params: TR, body: VerifyIdentity }), async (req, res) => {
    res.json(await erasure.verifyIdentity(req.ctx, req.valid.params.requestId, req.valid.body));
  });
  r.post(t('/erasure-requests/:requestId/plan'), ...scoped, requirePermission('erasure.manage'), validate({ params: TR, body: Empty }), async (req, res) => {
    res.json(await erasure.plan(req.ctx, req.valid.params.requestId));
  });
  r.post(t('/erasure-requests/:requestId/execute'), ...scoped, requirePermission('erasure.manage'), validate({ params: TR, body: Empty }), async (req, res) => {
    res.json(await erasure.execute(req.ctx, req.valid.params.requestId));
  });
  // Finalise a request that completed with exceptions: issues a certificate that lists them. No retries afterwards.
  r.post(t('/erasure-requests/:requestId/certificate'), ...scoped, requirePermission('erasure.manage'), validate({ params: TR, body: Empty }), async (req, res) => {
    res.status(201).json(await erasure.issueCertificate(req.ctx, req.valid.params.requestId));
  });
  r.get(t('/erasure-requests/:requestId/certificate'), ...scoped, requirePermission('erasure.read'), validate({ params: TR }), async (req, res) => {
    res.json(await erasure.getCertificate(req.ctx.tenant.id, req.valid.params.requestId));
  });
  r.get(t('/erasure-requests/:requestId/certificate/verify'), ...scoped, requirePermission('erasure.read'), validate({ params: TR }), async (req, res) => {
    res.json(await erasure.verifyCertificate(req.ctx.tenant.id, req.valid.params.requestId));
  });

  // Retention
  r.post(t('/retention/schedules'), ...scoped, requirePermission('retention.manage'), validate({ params: T, body: Schedule }), async (req, res) => {
    res.status(201).json(await retention.createSchedule(req.ctx, req.valid.body));
  });
  r.get(t('/retention/schedules'), ...scoped, requirePermission('erasure.read'), validate({ params: T }), async (req, res) => {
    res.json({ schedules: await retention.list(req.ctx.tenant.id) });
  });
  r.post(t('/retention/schedules/:scheduleId/cancel'), ...scoped, requirePermission('retention.manage'), validate({ params: TSched, body: Empty }), async (req, res) => {
    res.json(await retention.cancel(req.ctx, req.valid.params.scheduleId));
  });
  r.post(t('/retention/run'), ...scoped, requirePermission('retention.manage'), validate({ params: T, body: Run }), async (req, res) => {
    res.json(await retention.run(req.ctx, req.valid.body));
  });

  return r;
}

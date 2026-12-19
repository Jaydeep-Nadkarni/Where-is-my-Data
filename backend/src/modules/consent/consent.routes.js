import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { requireServiceToken } from '../service-tokens/serviceTokens.js';
import { SubjectRef } from '../subjects/subjects.js';
import { withTenant } from '../../db/context.js';

const FieldName = z.string().regex(/^[a-z][a-z0-9_]{0,49}$/);
const PurposeKey = z.string().regex(/^[a-z][a-z0-9_]{1,49}$/);
const NoticeVersion = z.string().min(1).max(50);

const PurposeBody = z.object({
  key: PurposeKey, name: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(2000),
  fields: z.array(FieldName).min(1).max(50).refine((a) => new Set(a).size === a.length, 'fields must be unique'),
  notice_version: NoticeVersion,
}).strict();

// The same body grants or withdraws: { fields: { phone: true } } vs { fields: { phone: false } }.
const ConsentBody = z.object({
  fields: z.record(FieldName, z.boolean()).refine((o) => Object.keys(o).length >= 1 && Object.keys(o).length <= 50, 'one to fifty fields'),
  notice_version: NoticeVersion.optional(),
  context: z.object({
    channel: z.enum(['web', 'app', 'phone', 'email', 'in_person', 'api']).optional(),
    note: z.string().max(500).optional(),
  }).strict().optional(),
}).strict();

const SubjectParams = z.object({ tenantId: z.uuid(), subjectRef: SubjectRef });
const SubjectPurposeParams = SubjectParams.extend({ purpose: PurposeKey });
const InternalParams = z.object({ subjectRef: SubjectRef, purpose: PurposeKey });
const CheckBody = z.object({
  subject_ref: SubjectRef, purpose: PurposeKey, fields: z.array(FieldName).min(1).max(50), operation: z.string().max(100).optional(),
}).strict();

export function consentRoutes({ pool, consentService, auditService, tenantsService, serviceTokens }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];
  const staff = (req) => ({ type: 'user', id: req.ctx.user.id });

  r.get('/tenants/:tenantId/consent/purposes', ...scoped, requirePermission('tenant.read'), async (req, res) => {
    res.json({ purposes: await consentService.listPurposes(req.ctx.tenant.id) });
  });
  r.post('/tenants/:tenantId/consent/purposes', ...scoped, requirePermission('consent.manage'), validate({ body: PurposeBody }), async (req, res) => {
    res.status(201).json(await consentService.definePurpose(req.ctx, req.valid.body));
  });

  r.get('/tenants/:tenantId/subjects/:subjectRef/consents', ...scoped, requirePermission('consent.read'), validate({ params: SubjectParams }), async (req, res) => {
    res.json(await consentService.getConsents(req.ctx.tenant.id, req.valid.params.subjectRef));
  });
  // Staff recording a subject's choice (e.g. by phone). Grant and withdraw are the same call.
  r.put('/tenants/:tenantId/subjects/:subjectRef/consents/:purpose', ...scoped, requirePermission('consent.manage'),
    validate({ params: SubjectPurposeParams, body: ConsentBody }), async (req, res) => {
      const { subjectRef, purpose } = req.valid.params;
      res.json(await consentService.setConsent(req.ctx.tenant.id, staff(req), subjectRef, purpose, req.valid.body));
    });
  r.get('/tenants/:tenantId/subjects/:subjectRef/consent-history', ...scoped, requirePermission('consent.read'), validate({ params: SubjectParams }), async (req, res) => {
    res.json(await consentService.history(req.ctx.tenant.id, req.valid.params.subjectRef));
  });
  r.get('/tenants/:tenantId/consent/decisions', ...scoped, requirePermission('consent.read'),
    validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(500).default(50) }).strict() }), async (req, res) => {
      res.json({ decisions: await consentService.decisions(req.ctx.tenant.id, req.valid.query.limit) });
    });
  r.get('/tenants/:tenantId/consent/verify', ...scoped, requirePermission('consent.read'), async (req, res) => {
    res.json(await withTenant(pool, req.ctx.tenant.id, (c) => auditService.verify(c, req.ctx.tenant.id, 'consent')));
  });
  r.post('/tenants/:tenantId/consent/checkpoints', ...scoped, requirePermission('audit.checkpoint'), async (req, res) => {
    const out = await withTenant(pool, req.ctx.tenant.id, (c) => auditService.createCheckpoint(c, req.ctx.tenant.id, 'consent'));
    res.status(out.created ? 201 : 200).json(out.checkpoint);
  });

  // Integration endpoints (service token). The integrated app relays the data subject's own choice.
  r.put('/internal/subjects/:subjectRef/consents/:purpose', requireServiceToken(serviceTokens),
    validate({ params: InternalParams, body: ConsentBody }), async (req, res) => {
      const { subjectRef, purpose } = req.valid.params;
      const actor = { type: 'service', id: req.service.id };
      const body = { ...req.valid.body, context: { ...req.valid.body.context, on_behalf_of: 'data_subject' } };
      res.json(await consentService.setConsent(req.service.tenantId, actor, subjectRef, purpose, body));
    });
  r.post('/internal/consent/check', requireServiceToken(serviceTokens), validate({ body: CheckBody }), async (req, res) => {
    res.json(await consentService.check(req.service.tenantId, req.valid.body));
  });

  return r;
}

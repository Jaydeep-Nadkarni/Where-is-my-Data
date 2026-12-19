// Event ingest: integrations POST batches of shared EventEnvelope objects with a service token.
// Events are stored idempotently (event_id) in ingested_events, which acts as the outbox for the
// Phase 4 detection workers. Nothing here interprets payloads yet.
import { Router } from 'express';
import { z } from 'zod';
import { EventEnvelope } from '@wimd/schemas';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { requireServiceToken } from '../service-tokens/serviceTokens.js';
import { withTenant } from '../../db/context.js';
import { forbidden } from '../../utils/errors.js';

export const MAX_BATCH = 100;
const MAX_PAYLOAD_BYTES = 16 * 1024;

const IngestBody = z.object({ events: z.array(EventEnvelope).min(1).max(MAX_BATCH) }).strict();
const ListQuery = z.object({
  type: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

export function createEventsService({ pool }) {
  async function ingest(service, events) {
    for (const e of events) {
      // A token may only submit events for its own declared source.
      if (e.source !== service.source) throw forbidden(`Token may only submit events with source "${service.source}"`);
      if (Buffer.byteLength(JSON.stringify(e.payload)) > MAX_PAYLOAD_BYTES) throw forbidden('Event payload too large');
    }
    return withTenant(pool, service.tenantId, async (c) => {
      let accepted = 0;
      for (const e of events) {
        const { rowCount } = await c.query(
          `INSERT INTO ingested_events (event_id, tenant_id, source, type, occurred_at, actor_type, actor_id, actor_verified, evidence_level, payload, service_token_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (event_id) DO NOTHING`,
          // actor_verified is forced to false: an integration's claim about who acted is not authenticated by us.
          [e.event_id, service.tenantId, e.source, e.type, e.occurred_at, e.actor.type, e.actor.id, false, e.evidence_level ?? null, e.payload, service.id],
        );
        accepted += rowCount;
      }
      return { accepted, duplicates: events.length - accepted };
    });
  }

  const list = (tenantId, { type, limit }) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT event_id, source, type, occurred_at, received_at, actor_type, actor_id, actor_verified, evidence_level, payload
     FROM ingested_events WHERE ($1::text IS NULL OR type = $1) ORDER BY occurred_at DESC LIMIT $2`, [type ?? null, limit],
  )).rows);

  return { ingest, list };
}

export function eventsRoutes({ eventsService, serviceTokens, tenantsService }) {
  const r = Router();
  r.post('/internal/events', requireServiceToken(serviceTokens), validate({ body: IngestBody }), async (req, res) => {
    res.status(202).json(await eventsService.ingest(req.service, req.valid.body.events));
  });
  r.get('/tenants/:tenantId/events', requireAuth(), tenantContext(tenantsService), requirePermission('events.read'), validate({ query: ListQuery }), async (req, res) => {
    res.json({ events: await eventsService.list(req.ctx.tenant.id, req.valid.query) });
  });
  return r;
}

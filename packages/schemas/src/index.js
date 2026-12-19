// Shared contracts used by the backend, extension, desktop app and seed hook.
// Phase 1 defines only the cross-component envelopes; module-specific payloads are added with their modules.
import { z } from 'zod';

/**
 * Evidence levels (see Claude.md §9):
 *  1 = destination connection observed
 *  2 = data category inferred from available evidence
 *  3 = actual field observed in an accessible, authorised payload
 */
export const EvidenceLevel = z.union([z.literal(1), z.literal(2), z.literal(3)]);

export const EventSource = z.enum(['seed_hook', 'extension', 'desktop', 'backend', 'ml_engine']);

// Event types are namespaced "<domain>.<action>", lower snake case.
export const EventType = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, 'expected "<domain>.<action>"').max(100);

export const Actor = z.object({
  type: z.enum(['user', 'staff', 'service', 'device', 'system', 'unknown']),
  id: z.string().min(1).max(200),
  // true only when the backend authenticated this actor; seed log names (e.g. "staff_9") are NOT verified.
  verified: z.boolean(),
}).strict();

export const EventEnvelope = z.object({
  event_id: z.uuid(),
  source: EventSource,
  type: EventType,
  occurred_at: z.iso.datetime({ offset: true }),
  actor: Actor,
  evidence_level: EvidenceLevel.optional(),
  // Payload shape is validated by the owning module; the envelope caps its size via the HTTP body limit.
  payload: z.record(z.string(), z.unknown()),
}).strict();

export const ApiError = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    request_id: z.string().optional(),
    details: z.unknown().optional(),
  }).strict(),
}).strict();

export { z };

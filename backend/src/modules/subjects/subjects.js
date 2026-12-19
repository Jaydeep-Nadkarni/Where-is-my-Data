// Data subjects: people whose data an integrated application holds, identified by that app's own id.
import { z } from 'zod';

// Conservative charset: seed ids look like "user_402". No slashes, so refs are safe in paths and logs.
export const SubjectRef = z.string().regex(/^[A-Za-z0-9._:@-]{1,200}$/, 'invalid subject reference');

export async function findSubject(client, tenantId, externalRef) {
  const { rows } = await client.query(
    'SELECT id, external_ref, legal_hold, legal_hold_reason, erased_at, created_at FROM data_subjects WHERE tenant_id = $1 AND external_ref = $2',
    [tenantId, externalRef],
  );
  return rows[0] ?? null;
}

export async function getOrCreateSubject(client, tenantId, externalRef) {
  await client.query('INSERT INTO data_subjects (tenant_id, external_ref) VALUES ($1, $2) ON CONFLICT (tenant_id, external_ref) DO NOTHING', [tenantId, externalRef]);
  return findSubject(client, tenantId, externalRef);
}

export async function setLegalHold(client, tenantId, subjectId, hold, reason) {
  await client.query('UPDATE data_subjects SET legal_hold = $3, legal_hold_reason = $4 WHERE tenant_id = $1 AND id = $2', [tenantId, subjectId, hold, hold ? reason : null]);
}

-- 0011: delete a person from the connected seed app (D54). One row per request; per-storage results and the
-- signed receipt are kept. Only digests of the identifiers are stored, never the person's email or phone.
CREATE TABLE deletion_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id      uuid NOT NULL REFERENCES data_subjects(id),
  requested_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  status          text NOT NULL CHECK (status IN ('running', 'completed', 'completed_with_exceptions', 'failed')),
  results         jsonb NOT NULL DEFAULT '[]',
  checks          jsonb,
  receipt         jsonb,
  receipt_sha256  text,
  key_id          text,
  signature       text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz
);
CREATE INDEX deletion_requests_tenant_idx ON deletion_requests (tenant_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON deletion_requests TO wimd_app;
ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY deletion_requests_scope ON deletion_requests TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

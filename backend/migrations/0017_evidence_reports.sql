-- 0017 (D62): signed evidence reports (PDF rendered from the stored, signed content).
CREATE TABLE evidence_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('incident', 'customer')),
  ref         text NOT NULL,
  content     jsonb NOT NULL,
  sha256      text NOT NULL,
  signature   text NOT NULL,
  key_id      text NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_reports_idx ON evidence_reports (tenant_id, created_at DESC);
GRANT SELECT, INSERT ON evidence_reports TO wimd_app;
ALTER TABLE evidence_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY evidence_reports_scope ON evidence_reports TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

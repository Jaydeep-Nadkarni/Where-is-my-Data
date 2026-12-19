-- 0007 AI/ML results. Policy reports keep the document hash and every claim's excerpt; anomaly runs keep the
-- feature rows and scores. Both are advisory outputs: nothing here changes consent, erasure or incident state.
CREATE TABLE policy_reports (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site          text NOT NULL,
  requested_url text NOT NULL,
  source_url    text NOT NULL,
  document_sha256 text NOT NULL CHECK (document_sha256 ~ '^[0-9a-f]{64}$'),
  method        text NOT NULL,
  report        jsonb NOT NULL,
  comparison    jsonb NOT NULL,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX policy_reports_tenant_idx ON policy_reports (tenant_id, created_at DESC);

CREATE TABLE anomaly_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  window_days integer NOT NULL,
  status      text NOT NULL,
  model       text,
  result      jsonb NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX anomaly_runs_tenant_idx ON anomaly_runs (tenant_id, created_at DESC);

GRANT SELECT, INSERT ON policy_reports, anomaly_runs TO wimd_app;
ALTER TABLE policy_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE anomaly_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY policy_reports_scope ON policy_reports TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
CREATE POLICY anomaly_runs_scope ON anomaly_runs TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

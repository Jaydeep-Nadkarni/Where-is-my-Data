-- 0013: stored AI write-ups (D60): weekly digests, incident explanations and policy insights.
-- Advisory text only; each row records the model and the deterministic inputs' digest it was written from.
CREATE TABLE ai_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('digest', 'incident_explainer', 'policy_insights')),
  ref         text NOT NULL,
  content     jsonb NOT NULL,
  model       text NOT NULL,
  input_sha256 text NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_notes_lookup_idx ON ai_notes (tenant_id, kind, ref, created_at DESC);
GRANT SELECT, INSERT ON ai_notes TO wimd_app;
ALTER TABLE ai_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_notes_scope ON ai_notes TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

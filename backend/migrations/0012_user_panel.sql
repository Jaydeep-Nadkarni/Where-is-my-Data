-- 0012: user panel for the seed app's customers (D55), their deletion requests, and simulated leak emails.
-- Sign-in is simulated: a one-time code is shown on screen instead of being emailed. Codes and session tokens
-- are stored only as SHA-256 digests.

-- The panel finds the space that owns the seed app before any tenant is known (read-only, system context).
CREATE POLICY integrations_system_read ON integrations FOR SELECT TO wimd_app USING (wimd_system_context());

CREATE TABLE portal_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id  uuid NOT NULL REFERENCES data_subjects(id) ON DELETE CASCADE,
  code_hash   bytea NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_codes_subject_idx ON portal_codes (subject_id, created_at DESC);

CREATE TABLE portal_sessions (
  token_hash  bytea PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id  uuid NOT NULL REFERENCES data_subjects(id) ON DELETE CASCADE,
  csrf_hash   bytea NOT NULL,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A customer's request about their data. Only deletion for now; decided by the space owner.
CREATE TABLE subject_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id          uuid NOT NULL REFERENCES data_subjects(id),
  kind                text NOT NULL CHECK (kind IN ('deletion')),
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'completed_with_exceptions', 'rejected', 'withdrawn')),
  reason              text CHECK (length(reason) <= 1000),
  decision_note       text CHECK (length(decision_note) <= 1000),
  decided_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  deletion_request_id uuid REFERENCES deletion_requests(id),
  due_at              timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  decided_at          timestamptz
);
-- One open request per person and kind.
CREATE UNIQUE INDEX subject_requests_open_idx ON subject_requests (subject_id, kind) WHERE status = 'pending';
CREATE INDEX subject_requests_tenant_idx ON subject_requests (tenant_id, created_at DESC);

-- Simulated emails shown in the customer's user panel. Nothing is sent outside the app.
CREATE TABLE subject_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id   uuid NOT NULL REFERENCES data_subjects(id) ON DELETE CASCADE,
  incident_id  uuid REFERENCES incidents(id) ON DELETE SET NULL,
  kind         text NOT NULL CHECK (kind IN ('breach_notice', 'request_update')),
  subject_line text NOT NULL CHECK (length(subject_line) <= 300),
  body         text NOT NULL CHECK (length(body) <= 8000),
  simulated    boolean NOT NULL DEFAULT true CHECK (simulated),
  sent_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  read_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subject_messages_breach_once_idx ON subject_messages (incident_id, subject_id) WHERE kind = 'breach_notice';
CREATE INDEX subject_messages_subject_idx ON subject_messages (subject_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON portal_codes, portal_sessions, subject_requests, subject_messages TO wimd_app;
ALTER TABLE portal_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subject_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE subject_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY portal_codes_scope ON portal_codes TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
-- Session lookup happens before the tenant is known.
CREATE POLICY portal_sessions_scope ON portal_sessions TO wimd_app
  USING (tenant_id = wimd_current_tenant() OR wimd_system_context()) WITH CHECK (tenant_id = wimd_current_tenant() OR wimd_system_context());
CREATE POLICY subject_requests_scope ON subject_requests TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
CREATE POLICY subject_messages_scope ON subject_messages TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

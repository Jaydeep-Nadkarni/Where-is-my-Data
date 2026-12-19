-- 0003 governance: data subjects, consent, storage registry, erasure, retention, notifications.
-- Every table here is tenant-owned and protected by row-level security for wimd_app.
-- Consent history itself lives in audit_events under chain 'consent:<tenant>' (hash-chained, append-only).

-- ───────────── data subjects ─────────────
-- external_ref is the identifier used by the integrated application (e.g. seed 'user_402').
-- The audit and consent chains reference data_subjects.id (a UUID), never the external ref or contact data.
CREATE TABLE data_subjects (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  external_ref     text NOT NULL CHECK (length(external_ref) BETWEEN 1 AND 200),
  legal_hold       boolean NOT NULL DEFAULT false,
  legal_hold_reason text,
  erased_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, external_ref)
);

-- ───────────── consent ─────────────
CREATE TABLE consent_purposes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key            text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,49}$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description    text NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  fields         text[] NOT NULL CHECK (cardinality(fields) BETWEEN 1 AND 50),
  notice_version text NOT NULL CHECK (length(notice_version) BETWEEN 1 AND 50),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);

-- Current state: one row per (subject, purpose, field). Absence of a row means "never granted".
CREATE TABLE consent_records (
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id     uuid NOT NULL REFERENCES data_subjects(id) ON DELETE CASCADE,
  purpose_id     uuid NOT NULL REFERENCES consent_purposes(id) ON DELETE CASCADE,
  field          text NOT NULL,
  granted        boolean NOT NULL,
  notice_version text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  last_event_seq bigint NOT NULL,
  PRIMARY KEY (subject_id, purpose_id, field)
);
CREATE INDEX consent_records_tenant_idx ON consent_records (tenant_id);

-- Every enforcement decision (allowed or denied), so a blocked operation is provable afterwards.
CREATE TABLE consent_decisions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id  uuid REFERENCES data_subjects(id) ON DELETE SET NULL,
  purpose_key text NOT NULL,
  fields      text[] NOT NULL,
  allowed     boolean NOT NULL,
  reason      text NOT NULL,
  operation   text,
  decided_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consent_decisions_tenant_idx ON consent_decisions (tenant_id, decided_at DESC);

-- ───────────── integrations and storage registry ─────────────
-- A physical integration (e.g. the seed app) can be bound to exactly one tenant.
CREATE TABLE integrations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('seed_app')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind)
);

CREATE TABLE data_assets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  integration_id      uuid NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  key                 text NOT NULL,                 -- stable id, e.g. 'sqlite.users'
  name                text NOT NULL,
  storage_type        text NOT NULL CHECK (storage_type IN ('sqlite', 'json', 'log', 'cache', 'backup', 'export')),
  location            text NOT NULL,                 -- path relative to the integration root
  subject_key         text NOT NULL,                 -- how records map to a subject
  personal_fields     text[] NOT NULL,
  business_fields     text[] NOT NULL DEFAULT '{}',
  discovery_method    text NOT NULL,
  erasure_strategy    text NOT NULL,
  verification_method text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);

CREATE TABLE data_lineage (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  from_asset_id uuid NOT NULL REFERENCES data_assets(id) ON DELETE CASCADE,
  to_asset_id   uuid NOT NULL REFERENCES data_assets(id) ON DELETE CASCADE,
  relation      text NOT NULL CHECK (relation IN ('foreign_key', 'copy', 'derived', 'logged_by', 'linked_by_contact')),
  evidence      text NOT NULL,
  UNIQUE (from_asset_id, to_asset_id, relation)
);

-- ───────────── erasure ─────────────
CREATE TABLE erasure_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id         uuid NOT NULL REFERENCES data_subjects(id),
  kind               text NOT NULL CHECK (kind IN ('on_demand', 'retention')),
  status             text NOT NULL CHECK (status IN ('received', 'identity_verified', 'planned', 'blocked', 'executing', 'completed', 'completed_with_exceptions', 'failed')),
  requested_by       uuid REFERENCES users(id),
  identity_method    text,
  identity_note      text,
  -- Identifiers resolved at planning time. Raw values are needed to find copies in logs and files;
  -- they are replaced by SHA-256 digests once the certificate is issued.
  identifiers        jsonb,
  blocked_reason     text,
  plan               jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX erasure_requests_tenant_idx ON erasure_requests (tenant_id, created_at DESC);
CREATE UNIQUE INDEX erasure_one_open_per_subject ON erasure_requests (subject_id)
  WHERE status IN ('received', 'identity_verified', 'planned', 'executing');
CREATE TRIGGER erasure_requests_touch BEFORE UPDATE ON erasure_requests FOR EACH ROW EXECUTE FUNCTION wimd_touch_updated_at();

CREATE TABLE erasure_actions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_id       uuid NOT NULL REFERENCES erasure_requests(id) ON DELETE CASCADE,
  asset_id         uuid NOT NULL REFERENCES data_assets(id),
  strategy         text NOT NULL,
  planned_count    integer NOT NULL,
  processed_count  integer,
  outcome          text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'erased', 'anonymised', 'none_found', 'failed', 'skipped_hold')),
  verification     text NOT NULL DEFAULT 'pending' CHECK (verification IN ('pending', 'verified', 'unverified', 'failed')),
  before_hash      text,
  after_hash       text,
  attempts         integer NOT NULL DEFAULT 0,
  error            text,
  details          jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, asset_id)
);
CREATE TRIGGER erasure_actions_touch BEFORE UPDATE ON erasure_actions FOR EACH ROW EXECUTE FUNCTION wimd_touch_updated_at();

CREATE TABLE erasure_certificates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_id uuid NOT NULL UNIQUE REFERENCES erasure_requests(id),
  body       jsonb NOT NULL,
  body_hash  text NOT NULL,
  key_id     text NOT NULL,
  signature  text NOT NULL,
  issued_at  timestamptz NOT NULL
);
CREATE TRIGGER erasure_certificates_append_only BEFORE UPDATE OR DELETE ON erasure_certificates
  FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation();

-- ───────────── retention ─────────────
CREATE TABLE retention_schedules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id     uuid NOT NULL REFERENCES data_subjects(id),
  reason         text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  due_at         timestamptz NOT NULL,
  notice_days    integer NOT NULL CHECK (notice_days BETWEEN 0 AND 365),
  status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'notified', 'erasure_requested', 'blocked', 'cancelled')),
  notice_sent_at timestamptz,
  erasure_request_id uuid REFERENCES erasure_requests(id),
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX retention_one_active_per_subject ON retention_schedules (subject_id) WHERE status IN ('scheduled', 'notified');
CREATE TRIGGER retention_touch BEFORE UPDATE ON retention_schedules FOR EACH ROW EXECUTE FUNCTION wimd_touch_updated_at();

-- Outbound notices. Phase 3 only records them as simulated: nothing is actually sent.
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject_id  uuid REFERENCES data_subjects(id),
  kind        text NOT NULL CHECK (kind IN ('retention_advance_notice', 'erasure_completed')),
  channel     text NOT NULL DEFAULT 'simulated',
  status      text NOT NULL DEFAULT 'simulated' CHECK (status IN ('simulated', 'sent', 'failed')),
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ───────────── grants and RLS ─────────────
GRANT SELECT, INSERT, UPDATE ON data_subjects, consent_purposes, consent_records, integrations, data_assets,
  data_lineage, erasure_requests, erasure_actions, retention_schedules TO wimd_app;
GRANT SELECT, INSERT ON consent_decisions, erasure_certificates, notifications TO wimd_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['data_subjects','consent_purposes','consent_records','consent_decisions','integrations','data_assets',
                           'data_lineage','erasure_requests','erasure_actions','erasure_certificates','retention_schedules','notifications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant())', t || '_scope', t);
  END LOOP;
END $$;

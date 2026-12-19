-- 0002 identity, tenancy, service tokens, audit chain and event ingest.
--
-- Runtime role: the backend connects as the migration owner but switches to wimd_app (startup option
-- "-c role=wimd_app"). wimd_app is not a table owner, so row-level security and the narrowed grants below
-- apply to every query the application makes. This guards against application bugs; it is not a defence
-- against an attacker who controls the backend process (see docs/SECURITY_MODEL.md).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'wimd_app') THEN
    CREATE ROLE wimd_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
GRANT wimd_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO wimd_app;

-- Request-scoped context helpers (set with set_config(..., true) inside a transaction).
CREATE OR REPLACE FUNCTION wimd_current_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION wimd_system_context() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$;

-- ───────────── identities (global, not tenant-owned) ─────────────
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE CHECK (length(email) <= 254),
  password_hash text NOT NULL,
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION wimd_touch_updated_at();

-- Opaque session tokens: only the SHA-256 of the token is stored.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   bytea NOT NULL UNIQUE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

-- ───────────── tenancy ─────────────
CREATE TABLE tenants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  mode       text NOT NULL CHECK (mode IN ('personal', 'enterprise')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Exactly one personal tenant per user.
CREATE UNIQUE INDEX tenants_one_personal_per_user ON tenants (created_by) WHERE mode = 'personal';

CREATE TABLE tenant_members (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'admin', 'analyst', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX tenant_members_user_idx ON tenant_members (user_id);

-- Machine credentials for integrations (e.g. the seed app hook). Enterprise tenants only (enforced in service).
CREATE TABLE service_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  source     text NOT NULL CHECK (source IN ('seed_hook', 'extension', 'desktop', 'ml_engine')),
  token_hash bytea NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX service_tokens_tenant_idx ON service_tokens (tenant_id);

-- ───────────── audit chain ─────────────
-- One hash chain per tenant plus one "system" chain (tenant_id NULL) for identity events.
-- Rows hold identifiers only, never names, emails or IP addresses, so the append-only log never
-- has to be rewritten when a person's data is erased.
CREATE TABLE audit_chain_heads (
  chain      text PRIMARY KEY,                -- 'system' or 'tenant:<uuid>'
  tenant_id  uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  seq        bigint NOT NULL,
  head_hash  text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chain       text NOT NULL,
  tenant_id   uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  seq         bigint NOT NULL CHECK (seq >= 1),
  occurred_at timestamptz NOT NULL,
  actor_type  text NOT NULL,
  actor_id    text,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash   text NOT NULL,
  hash        text NOT NULL,
  UNIQUE (chain, seq)
);
CREATE INDEX audit_events_tenant_idx ON audit_events (tenant_id, seq);
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION wimd_reject_mutation();

-- Ed25519-signed snapshots of a chain head. A deleted tail is detectable once a later checkpoint exists.
CREATE TABLE audit_checkpoints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chain      text NOT NULL,
  tenant_id  uuid REFERENCES tenants(id) ON DELETE RESTRICT,
  up_to_seq  bigint NOT NULL,
  head_hash  text NOT NULL,
  key_id     text NOT NULL,
  signature  text NOT NULL,
  signed_at  timestamptz NOT NULL,
  UNIQUE (chain, up_to_seq)
);
CREATE TRIGGER audit_checkpoints_append_only BEFORE UPDATE OR DELETE ON audit_checkpoints
  FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation();

-- ───────────── ingested events (outbox for Phase 4 processors) ─────────────
CREATE TABLE ingested_events (
  event_id       uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source         text NOT NULL,
  type           text NOT NULL,
  occurred_at    timestamptz NOT NULL,
  received_at    timestamptz NOT NULL DEFAULT now(),
  actor_type     text NOT NULL,
  actor_id       text NOT NULL,
  actor_verified boolean NOT NULL,
  evidence_level smallint CHECK (evidence_level BETWEEN 1 AND 3),
  payload        jsonb NOT NULL,
  service_token_id uuid REFERENCES service_tokens(id),
  processed_at   timestamptz
);
CREATE INDEX ingested_events_tenant_time_idx ON ingested_events (tenant_id, occurred_at DESC);
CREATE INDEX ingested_events_unprocessed_idx ON ingested_events (received_at) WHERE processed_at IS NULL;

-- ───────────── grants for the runtime role ─────────────
GRANT SELECT, INSERT, UPDATE ON users TO wimd_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO wimd_app;
GRANT SELECT, INSERT ON tenants TO wimd_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_members TO wimd_app;
GRANT SELECT, INSERT, UPDATE ON service_tokens TO wimd_app;
GRANT SELECT, INSERT, UPDATE ON audit_chain_heads TO wimd_app;
GRANT SELECT, INSERT ON audit_events TO wimd_app;          -- no UPDATE/DELETE: append-only
GRANT SELECT, INSERT ON audit_checkpoints TO wimd_app;     -- no UPDATE/DELETE: append-only
GRANT SELECT, INSERT, UPDATE ON ingested_events TO wimd_app;
GRANT SELECT ON schema_migrations TO wimd_app;           -- readiness check only

-- ───────────── row-level security on tenant-owned data ─────────────
-- Tenant-owned rows are visible only when app.tenant_id is set to that tenant. The system chain is visible
-- only in system context. tenants/tenant_members are authorisation sources and are checked in the service layer.
ALTER TABLE audit_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_chain_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ingested_events   ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_tokens    ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_events_scope ON audit_events TO wimd_app
  USING      ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()))
  WITH CHECK ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()));
CREATE POLICY audit_checkpoints_scope ON audit_checkpoints TO wimd_app
  USING      ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()))
  WITH CHECK ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()));
CREATE POLICY audit_chain_heads_scope ON audit_chain_heads TO wimd_app
  USING      ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()))
  WITH CHECK ((tenant_id IS NOT NULL AND tenant_id = wimd_current_tenant()) OR (tenant_id IS NULL AND wimd_system_context()));
CREATE POLICY ingested_events_scope ON ingested_events TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
-- Service-token lookup by hash happens before the tenant is known, so it runs in system context.
CREATE POLICY service_tokens_scope ON service_tokens TO wimd_app
  USING (tenant_id = wimd_current_tenant() OR wimd_system_context())
  WITH CHECK (tenant_id = wimd_current_tenant());

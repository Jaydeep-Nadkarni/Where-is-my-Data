-- 0015 (D62): notification centre, per-tenant settings, desktop idle/country columns.
ALTER TABLE device_net_connections ADD COLUMN country text, ADD COLUMN idle_connections integer NOT NULL DEFAULT 0 CHECK (idle_connections >= 0);

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  severity    text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text NOT NULL CHECK (length(body) <= 2000),
  link        text,
  evidence    jsonb NOT NULL DEFAULT '{}',
  dedup_key   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  UNIQUE (tenant_id, dedup_key)
);
CREATE INDEX notifications_list_idx ON notifications (tenant_id, created_at DESC);

CREATE TABLE tenant_settings (
  tenant_id        uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  retention_days   integer NOT NULL DEFAULT 730 CHECK (retention_days BETWEEN 30 AND 3650),
  alerts_off       text[] NOT NULL DEFAULT '{}',
  updated_at       timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON notifications, tenant_settings TO wimd_app;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY notifications_scope ON notifications TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
CREATE POLICY tenant_settings_scope ON tenant_settings TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

-- Tenants that have something to watch (a device or the seed integration), for the alerts worker.
CREATE FUNCTION wimd_tenants_to_watch() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT tenant_id FROM devices WHERE revoked_at IS NULL UNION SELECT tenant_id FROM integrations $$;
REVOKE ALL ON FUNCTION wimd_tenants_to_watch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wimd_tenants_to_watch() TO wimd_app;

-- 0005 personal mode: enrolled devices (browser extension, later desktop) and observed website connections.
-- The extension sends hostnames only: no paths, query strings, headers, cookies or bodies (evidence level 1).

CREATE TABLE device_enrolment_codes (
  code_hash   text PRIMARY KEY,                    -- SHA-256 of the one-time code
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('extension','desktop')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('extension','desktop')),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  token_hash    text NOT NULL UNIQUE,
  enrolled_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX devices_tenant_idx ON devices (tenant_id);

-- One row per device, day, page site, destination host and request type, with a count.
CREATE TABLE website_connections (
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id        uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day              date NOT NULL,
  page_site        text NOT NULL,                  -- registrable domain of the page (approximate eTLD+1)
  request_host     text NOT NULL,
  request_site     text NOT NULL,
  request_type     text NOT NULL,
  third_party      boolean NOT NULL,
  tracker_category text,                            -- from the curated registry; NULL = not in registry
  tracker_entity   text,
  count            integer NOT NULL CHECK (count > 0),
  first_seen       timestamptz NOT NULL,
  last_seen        timestamptz NOT NULL,
  PRIMARY KEY (device_id, day, page_site, request_host, request_type)
);
CREATE INDEX website_connections_tenant_idx ON website_connections (tenant_id, day DESC);

GRANT SELECT, INSERT, UPDATE ON device_enrolment_codes, devices, website_connections TO wimd_app;
GRANT DELETE ON device_enrolment_codes TO wimd_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['device_enrolment_codes','devices','website_connections']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
-- Code redemption and device-token lookup happen before the tenant is known, so they run in system context.
CREATE POLICY device_enrolment_codes_scope ON device_enrolment_codes TO wimd_app
  USING (tenant_id = wimd_current_tenant() OR wimd_system_context()) WITH CHECK (tenant_id = wimd_current_tenant() OR wimd_system_context());
CREATE POLICY devices_scope ON devices TO wimd_app
  USING (tenant_id = wimd_current_tenant() OR wimd_system_context()) WITH CHECK (tenant_id = wimd_current_tenant() OR wimd_system_context());
CREATE POLICY website_connections_scope ON website_connections TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

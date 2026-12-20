-- 0016 (D62): third-party cookies (names and flags only, never values) and trackers loaded before a cookie banner
-- was answered, both from the browser extension.
CREATE TABLE cookie_observations (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id     uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day           date NOT NULL,
  page_site     text NOT NULL,
  cookie_site   text NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  days          integer,
  secure        boolean NOT NULL,
  http_only     boolean NOT NULL,
  same_site     text NOT NULL CHECK (same_site IN ('no_restriction', 'lax', 'strict', 'unspecified')),
  tracker_entity text,
  last_seen     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, day, page_site, cookie_site, name)
);
CREATE TABLE consent_observations (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id     uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day           date NOT NULL,
  page_site     text NOT NULL,
  banner        boolean NOT NULL,
  visits        integer NOT NULL CHECK (visits > 0),
  visits_with_trackers_before integer NOT NULL CHECK (visits_with_trackers_before >= 0),
  trackers_before text[] NOT NULL DEFAULT '{}',
  first_seen    timestamptz NOT NULL,
  last_seen     timestamptz NOT NULL,
  PRIMARY KEY (device_id, day, page_site, banner)
);
CREATE INDEX cookie_obs_site_idx ON cookie_observations (tenant_id, page_site, day);
CREATE INDEX consent_obs_site_idx ON consent_observations (tenant_id, page_site, day);
GRANT SELECT, INSERT, UPDATE, DELETE ON cookie_observations, consent_observations TO wimd_app;
ALTER TABLE cookie_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_observations ENABLE ROW LEVEL SECURITY;
CREATE POLICY cookie_obs_scope ON cookie_observations TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());
CREATE POLICY consent_obs_scope ON consent_observations TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

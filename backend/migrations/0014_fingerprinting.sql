-- 0014: browser fingerprinting signals seen by the extension (D61). API use only: which technique a page's scripts
-- used and the site of the script that called it (when the browser reports it). No values, no page contents.
CREATE TABLE fingerprint_observations (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id    uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day          date NOT NULL,
  page_site    text NOT NULL,
  technique    text NOT NULL CHECK (technique IN ('canvas', 'webgl', 'audio', 'fonts')),
  script_site  text NOT NULL DEFAULT '',
  count        integer NOT NULL CHECK (count > 0),
  first_seen   timestamptz NOT NULL,
  last_seen    timestamptz NOT NULL,
  PRIMARY KEY (device_id, day, page_site, technique, script_site)
);
CREATE INDEX fingerprint_obs_tenant_idx ON fingerprint_observations (tenant_id, page_site, day);
GRANT SELECT, INSERT, UPDATE, DELETE ON fingerprint_observations TO wimd_app;
ALTER TABLE fingerprint_observations ENABLE ROW LEVEL SECURITY;
CREATE POLICY fingerprint_obs_scope ON fingerprint_observations TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

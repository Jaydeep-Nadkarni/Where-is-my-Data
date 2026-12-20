-- 0010: website safety score inputs and the personal-data form check (extension 0.2).
-- insecure: a page on this site was loaded over plain http (observed by the extension).
ALTER TABLE website_connections ADD COLUMN insecure boolean NOT NULL DEFAULT false;

-- Kinds of personal data the user submitted in a form on a site. Never the values (the extension never reads them).
-- trackers_present lists known tracker domains loaded on that page at the time: evidence level 2 (inferred),
-- because the extension cannot see whether the data reached them.
CREATE TABLE form_submissions (
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id         uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day               date NOT NULL,
  page_site         text NOT NULL,
  action_host       text NOT NULL,
  action_site       text NOT NULL,
  kinds             text[] NOT NULL CHECK (cardinality(kinds) BETWEEN 1 AND 9),
  secure            boolean NOT NULL,
  trackers_present  text[] NOT NULL DEFAULT '{}',
  count             integer NOT NULL CHECK (count > 0),
  first_seen        timestamptz NOT NULL,
  last_seen         timestamptz NOT NULL,
  PRIMARY KEY (device_id, day, page_site, action_host, kinds)
);
CREATE INDEX form_submissions_tenant_idx ON form_submissions (tenant_id, day DESC);
GRANT SELECT, INSERT, UPDATE ON form_submissions TO wimd_app;
ALTER TABLE form_submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY form_submissions_scope ON form_submissions TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

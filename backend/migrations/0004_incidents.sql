-- 0004 breach and security intelligence: incidents produced by deterministic detection rules over ingested events.
-- An incident is a suspicion until a person confirms it. Nothing here notifies anyone outside the platform.

CREATE TABLE incidents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule             text NOT NULL CHECK (rule ~ '^[a-z][a-z0-9_]{1,49}$'),
  dedup_key        text NOT NULL,                  -- rule + actor + resource; new matches join the open incident
  status           text NOT NULL DEFAULT 'DETECTED'
                   CHECK (status IN ('DETECTED','TRIAGE','INVESTIGATING','CONFIRMED','FALSE_POSITIVE','CONTAINMENT','RESOLVED')),
  severity         text NOT NULL CHECK (severity IN ('low','medium','high')),
  confidence       numeric(3,2) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  title            text NOT NULL,
  detection_reason text NOT NULL,
  source           text NOT NULL,
  actor_id         text NOT NULL,
  actor_verified   boolean NOT NULL,                -- always false for integration events (see D-series in DECISIONS.md)
  resource         text NOT NULL,
  fields           text[] NOT NULL DEFAULT '{}',    -- personal fields involved (from the storage registry)
  record_count     integer NOT NULL DEFAULT 0,      -- rows accessed, summed over evidence events
  affected_status  text NOT NULL DEFAULT 'complete' CHECK (affected_status IN ('complete','partial')),
  event_count      integer NOT NULL DEFAULT 0,
  first_seen       timestamptz NOT NULL,
  last_seen        timestamptz NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incidents_tenant_idx ON incidents (tenant_id, last_seen DESC);
CREATE UNIQUE INDEX incidents_one_open_per_key ON incidents (tenant_id, dedup_key)
  WHERE status IN ('DETECTED','TRIAGE','INVESTIGATING');
CREATE TRIGGER incidents_touch BEFORE UPDATE ON incidents FOR EACH ROW EXECUTE FUNCTION wimd_touch_updated_at();

-- Evidence: the ingested events that triggered or joined the incident (append-only).
CREATE TABLE incident_evidence (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  event_id    uuid NOT NULL REFERENCES ingested_events(event_id),
  summary     jsonb NOT NULL,                       -- type, actor, resource, rows, columns (no personal values)
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (incident_id, event_id)
);
CREATE TRIGGER incident_evidence_append_only BEFORE UPDATE OR DELETE ON incident_evidence
  FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation();

-- Affected subjects, computed deterministically from record ids in the evidence.
CREATE TABLE incident_affected_subjects (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  subject_ref text NOT NULL,
  fields      text[] NOT NULL,
  basis       text NOT NULL,                        -- e.g. 'users row exported', 'owner of exported order'
  PRIMARY KEY (incident_id, subject_ref)
);
CREATE INDEX incident_affected_subjects_tenant_idx ON incident_affected_subjects (tenant_id);

-- Lifecycle history (append-only). Every transition is made by a named person.
CREATE TABLE incident_history (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  from_status text,
  to_status   text NOT NULL,
  actor_type  text NOT NULL CHECK (actor_type IN ('user','system')),
  actor_id    text NOT NULL,
  note        text CHECK (length(note) <= 2000),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER incident_history_append_only BEFORE UPDATE OR DELETE ON incident_history
  FOR EACH ROW EXECUTE FUNCTION wimd_reject_mutation();

GRANT SELECT, INSERT, UPDATE ON incidents, incident_affected_subjects TO wimd_app;
GRANT SELECT, INSERT ON incident_evidence, incident_history TO wimd_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['incidents','incident_evidence','incident_affected_subjects','incident_history']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I TO wimd_app USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant())', t || '_scope', t);
  END LOOP;
END $$;

-- The detection worker must find which tenants have unprocessed events without reading any tenant's rows.
-- This returns tenant ids only; the worker then reads events inside that tenant's RLS context.
CREATE FUNCTION wimd_tenants_with_pending_events() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS
$$ SELECT DISTINCT tenant_id FROM ingested_events WHERE processed_at IS NULL $$;
REVOKE ALL ON FUNCTION wimd_tenants_with_pending_events() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wimd_tenants_with_pending_events() TO wimd_app;

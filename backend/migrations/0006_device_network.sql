-- 0006 desktop agent telemetry: TCP connections per process and remote endpoint (metadata only).
-- remote_host comes from reverse DNS and may differ from the name the application actually asked for.
CREATE TABLE device_net_connections (
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  device_id        uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  day              date NOT NULL,
  process          text NOT NULL CHECK (length(process) BETWEEN 1 AND 260),
  remote_ip        inet NOT NULL,
  remote_port      integer NOT NULL CHECK (remote_port BETWEEN 1 AND 65535),
  protocol         text NOT NULL CHECK (protocol IN ('tcp')),
  remote_host      text,
  remote_site      text,
  scope            text NOT NULL CHECK (scope IN ('public','private')),
  tracker_category text,
  tracker_entity   text,
  connections      integer NOT NULL CHECK (connections > 0),
  first_seen       timestamptz NOT NULL,
  last_seen        timestamptz NOT NULL,
  PRIMARY KEY (device_id, day, process, remote_ip, remote_port)
);
CREATE INDEX device_net_connections_tenant_idx ON device_net_connections (tenant_id, day DESC);
GRANT SELECT, INSERT, UPDATE ON device_net_connections TO wimd_app;
ALTER TABLE device_net_connections ENABLE ROW LEVEL SECURITY;
CREATE POLICY device_net_connections_scope ON device_net_connections TO wimd_app
  USING (tenant_id = wimd_current_tenant()) WITH CHECK (tenant_id = wimd_current_tenant());

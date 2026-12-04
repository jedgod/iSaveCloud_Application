-- Verify actual schema conventions before applying. Additive tables only.
CREATE TABLE IF NOT EXISTS endpoint_security_events (
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO','LOW','MEDIUM','HIGH','CRITICAL')),
  occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB NOT NULL,
  PRIMARY KEY (tenant_id, device_id, event_id)
);
CREATE INDEX IF NOT EXISTS endpoint_security_events_device_time_idx
  ON endpoint_security_events (tenant_id, device_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS endpoint_disk_posture (
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ENABLED','DISABLED','ENABLING','UNKNOWN','NOT_SUPPORTED')),
  mechanism TEXT,
  volume_id TEXT,
  collected_at TIMESTAMPTZ NOT NULL,
  evidence_digest TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('SIGNED_AGENT','MDM')),
  PRIMARY KEY (tenant_id, device_id)
);

CREATE TABLE IF NOT EXISTS endpoint_security_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  incident_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','TRIAGED','CONTAINED','RESOLVED')),
  rationale TEXT NOT NULL,
  first_event_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS endpoint_incidents_tenant_status_idx
  ON endpoint_security_incidents (tenant_id, status, created_at DESC);

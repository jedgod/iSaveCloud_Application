-- Review actual repository identifiers and column types before applying.
-- This migration is additive. It intentionally does not alter PATPS/R6/R7 tables.

CREATE TABLE IF NOT EXISTS sil_command_nonces (
  tenant_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  nonce_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, device_id, nonce_hash)
);

CREATE INDEX IF NOT EXISTS sil_command_nonces_expiry_idx
  ON sil_command_nonces (expires_at);

CREATE TABLE IF NOT EXISTS sil_service_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  credential_thumbprint TEXT NOT NULL,
  capabilities TEXT[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at TIMESTAMPTZ,
  UNIQUE (tenant_id, service_name, credential_thumbprint)
);

CREATE TABLE IF NOT EXISTS sil_audit_events (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  device_id TEXT,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL,
  payload_hash CHAR(64),
  previous_hash CHAR(64),
  event_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sil_audit_events_tenant_time_idx
  ON sil_audit_events (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sil_key_registry (
  kid TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('COMMAND_SIGNING','AUDIT_CHECKPOINT','DEVICE_IDENTITY')),
  public_key_pem TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','RETIRING','REVOKED')),
  not_before TIMESTAMPTZ NOT NULL,
  not_after TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sil_security_incidents (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  incident_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  status TEXT NOT NULL CHECK (status IN ('OPEN','CONTAINED','INVESTIGATING','RESOLVED')),
  affected_resource TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

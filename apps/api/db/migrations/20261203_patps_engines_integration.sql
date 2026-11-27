-- PATPS engines integration (SIL + REP + DFE). Additive; sits beside 20261203_sil_security_isolation.sql and 20261203_patps_rep_dfe.sql (the packages' own tables, unchanged).
-- Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.

-- REP: an event id can be used once per device. Reserved in the same transaction as the event, so a failed ingest releases it and the agent can retry.
CREATE TABLE IF NOT EXISTS endpoint_event_reservations (
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  event_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, device_id, event_id)
);

-- REP: at most one OPEN incident of a type per device (new events of that type update it instead of piling up).
CREATE UNIQUE INDEX IF NOT EXISTS endpoint_incidents_one_open_per_type
  ON endpoint_security_incidents (tenant_id, device_id, incident_type) WHERE status = 'OPEN';

-- DFE: application-managed encrypted files. Only the WRAPPED data key is stored (never a plaintext key). Objects are immutable: a new object gets a new id.
CREATE TABLE IF NOT EXISTS dfe_encrypted_objects (
  tenant_id text NOT NULL,
  object_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  algorithm text NOT NULL CHECK (algorithm = 'AES-256-GCM'),
  kid text NOT NULL,
  wrapped_key text NOT NULL,
  nonce text NOT NULL,
  auth_tag text NOT NULL,
  ciphertext bytea NOT NULL,
  plaintext_bytes integer NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewrapped_at timestamptz,
  PRIMARY KEY (tenant_id, object_id)
);

-- SIL: signed, short-lived commands waiting for a device. No device consumer exists yet; signing needs a configured KMS key, so nothing is queued without one.
CREATE TABLE IF NOT EXISTS sil_signed_commands (
  command_id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  action text NOT NULL,
  payload jsonb NOT NULL,
  protected_header jsonb NOT NULL,
  signature text NOT NULL,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED','DELIVERED','EXPIRED','CANCELLED')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only: the audit chain and the evidence tables cannot be edited or deleted through the application.
CREATE OR REPLACE FUNCTION patps_engines_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS sil_audit_events_no_change ON sil_audit_events;
CREATE TRIGGER sil_audit_events_no_change BEFORE UPDATE OR DELETE ON sil_audit_events FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();
DROP TRIGGER IF EXISTS endpoint_security_events_no_change ON endpoint_security_events;
CREATE TRIGGER endpoint_security_events_no_change BEFORE UPDATE OR DELETE ON endpoint_security_events FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();

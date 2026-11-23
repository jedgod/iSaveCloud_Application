-- R7 zero-trust security: device trust (provisioned only by the verified R6 enrollment), deterministic risk, secure command queue,
-- incidents/alerts, evidence metadata, hash-chained audit. Adapted from the R7 reference pack to the live TEXT identifiers.
-- ADDITIVE ONLY. Requires 20261123_r6_device_attestation.sql. Rehearse on a disposable PostgreSQL database first;
-- do not run on production without a reviewed schema fingerprint and explicit approval.
CREATE SCHEMA IF NOT EXISTS r7;

CREATE TABLE IF NOT EXISTS r7.device_trust (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  owner_id text NOT NULL,
  state text NOT NULL DEFAULT 'unverified' CHECK (state IN ('unverified','verified','quarantined','revoked')),
  r6_key_id text,
  attested_at timestamptz,
  last_verified_at timestamptz,
  risk_score integer NOT NULL DEFAULT 100 CHECK (risk_score BETWEEN 0 AND 100),
  risk_updated_at timestamptz NOT NULL DEFAULT now(),
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS r7_trust_owner_idx ON r7.device_trust(owner_id);

CREATE TABLE IF NOT EXISTS r7.risk_events (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  device_id text REFERENCES devices(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  signals jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS r7_risk_owner_created_idx ON r7.risk_events(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS r7.commands (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('REQUEST_LOCATION','ENABLE_LOST_MODE','STOP_LOST_MODE','LOCK_DEVICE')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','acknowledged','failed','expired','cancelled')),
  request_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL,
  lease_until timestamptz,
  leased_at timestamptz,
  acknowledged_at timestamptz,
  result_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_key)
);
CREATE INDEX IF NOT EXISTS r7_command_pull_idx ON r7.commands(device_id, state, expires_at);

CREATE TABLE IF NOT EXISTS r7.command_receipts (
  command_id uuid PRIMARY KEY REFERENCES r7.commands(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  receipt_hash text NOT NULL CHECK (receipt_hash ~ '^[a-f0-9]{64}$'),
  verified_key_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Tamper-evident audit chain. Rows are append-only (trigger below); the head row serialises writers.
CREATE TABLE IF NOT EXISTS r7.audit_chain (
  id bigserial PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  owner_id text,
  event_type text NOT NULL,
  object_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash text NOT NULL,
  entry_hash text NOT NULL UNIQUE,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS r7.audit_head (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_hash text NOT NULL
);
INSERT INTO r7.audit_head(singleton, last_hash) VALUES (true, repeat('0', 64)) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION r7.audit_chain_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'r7.audit_chain is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS r7_audit_chain_no_update ON r7.audit_chain;
CREATE TRIGGER r7_audit_chain_no_update BEFORE UPDATE OR DELETE ON r7.audit_chain FOR EACH ROW EXECUTE FUNCTION r7.audit_chain_append_only();
DROP TRIGGER IF EXISTS r7_audit_chain_no_truncate ON r7.audit_chain;
CREATE TRIGGER r7_audit_chain_no_truncate BEFORE TRUNCATE ON r7.audit_chain FOR EACH STATEMENT EXECUTE FUNCTION r7.audit_chain_append_only();

CREATE TABLE IF NOT EXISTS r7.incidents (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  device_id text REFERENCES devices(id) ON DELETE SET NULL,
  severity text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved')),
  category text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS r7_incidents_owner_idx ON r7.incidents(owner_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS r7_one_open_risk_incident ON r7.incidents(device_id) WHERE status <> 'resolved' AND category = 'DEVICE_RISK';

CREATE TABLE IF NOT EXISTS r7.evidence (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  incident_id uuid REFERENCES r7.incidents(id),
  object_ref text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  classification text NOT NULL,
  retention_until timestamptz,
  legal_hold boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS r7.security_alerts (
  id uuid PRIMARY KEY,
  owner_id text,
  incident_id uuid REFERENCES r7.incidents(id),
  severity text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS r7_alerts_owner_idx ON r7.security_alerts(owner_id, created_at DESC);

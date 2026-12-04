-- PATPS (integrated). Three additive tables; nothing here duplicates the R6 device keys, the R7 trust/commands/audit chain or the recovery cases.
--   patps_device_ownership    the ownership state machine for a device (ACTIVE, MISSING_REPORTED, STOLEN_REPORTED, RECOVERED, ...), followed from the real recovery case
--   patps_device_capabilities what the device agent CLAIMS it can do; "verified" is never stored, it is derived on read from the R7 trust record
--   patps_evidence_snapshots  a sealed (sha256) manifest of the cloud-side evidence for a device, written when the owner asks to preserve it
-- ADDITIVE ONLY. Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.
CREATE TABLE IF NOT EXISTS patps_device_ownership (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN (
    'PENDING_VERIFICATION','ACTIVE','MISSING_REPORTED','STOLEN_REPORTED','RECOVERY_PENDING','RECOVERED','TRANSFER_PENDING','REVOKED','DISPUTED')),
  version bigint NOT NULL DEFAULT 1,
  verified_at timestamptz,
  last_transition_at timestamptz NOT NULL DEFAULT now(),
  last_transition_by text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patps_ownership_user_state_idx ON patps_device_ownership(user_id, state);

CREATE TABLE IF NOT EXISTS patps_device_capabilities (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ANDROID','IOS','WINDOWS','MACOS','LINUX','OTHER')),
  agent_version text,
  os_version text,
  management_mode text NOT NULL DEFAULT 'NONE' CHECK (management_mode IN ('NONE','ANDROID_DEVICE_OWNER','ANDROID_PROFILE_OWNER','APPLE_MDM','WINDOWS_MDM','OTHER')),
  claims jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS patps_evidence_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id text NOT NULL, -- no foreign key on purpose: sealed evidence must outlive the device record
  user_id text NOT NULL,
  recovery_case_id text,
  manifest jsonb NOT NULL,
  manifest_sha256 text NOT NULL CHECK (manifest_sha256 ~ '^[a-f0-9]{64}$'),
  created_by_session text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patps_evidence_device_idx ON patps_evidence_snapshots(device_id, created_at DESC);

-- A sealed snapshot cannot be edited or removed through the application.
CREATE OR REPLACE FUNCTION patps_reject_snapshot_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PATPS evidence snapshots are append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS patps_evidence_no_change ON patps_evidence_snapshots;
CREATE TRIGGER patps_evidence_no_change BEFORE UPDATE OR DELETE ON patps_evidence_snapshots FOR EACH ROW EXECUTE FUNCTION patps_reject_snapshot_mutation();

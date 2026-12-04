-- PATPS managed theft protection: Prevent Wipe and Remote Wipe (feature-flagged OFF: PATPS_REMOTE_WIPE_ENABLED must be "true" to queue a wipe).
-- Source: PATPS-v1-v10-managed-theft-protection (adapted). A separate, stricter queue for the two destructive/policy commands only; Lock, Locate, Lost Mode and
-- Backup keep using the R7 queue. ADDITIVE ONLY. Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema
-- fingerprint and explicit approval.
CREATE TABLE IF NOT EXISTS patps_management_enrollments (
  enrollment_id uuid PRIMARY KEY,
  user_id text NOT NULL,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  management_mode text NOT NULL CHECK (management_mode IN ('ANDROID_DEVICE_OWNER','APPLE_SUPERVISED_MDM')),
  status text NOT NULL CHECK (status IN ('PENDING','VERIFIED','REVOKED','FAILED')),
  platform_enrollment_ref text,
  public_key_pem text,
  key_fingerprint text,
  attestation jsonb NOT NULL DEFAULT '{}'::jsonb,
  claimed_capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  verified_capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  enrolled_at timestamptz,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patps_enrollment_owner_device_idx ON patps_management_enrollments(user_id, device_id, status);

CREATE TABLE IF NOT EXISTS patps_commands (
  id uuid PRIMARY KEY,
  user_id text NOT NULL,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES patps_management_enrollments(enrollment_id),
  command text NOT NULL CHECK (command IN ('PREVENT_WIPE','REMOTE_WIPE')),
  state text NOT NULL CHECK (state IN ('PENDING_AUTHORIZATION','QUEUED','LEASED','DELIVERED','ACKNOWLEDGED','RUNNING','COMPLETED','FAILED','EXPIRED','CANCELLED')),
  nonce text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  payload_digest text NOT NULL,
  result jsonb,
  recovery_case_id text,
  lease_owner text,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS patps_commands_queue_idx ON patps_commands(state, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS patps_one_active_wipe_per_device ON patps_commands(device_id)
  WHERE command = 'REMOTE_WIPE' AND state IN ('QUEUED','LEASED','DELIVERED','ACKNOWLEDGED','RUNNING');

CREATE TABLE IF NOT EXISTS patps_idempotency (
  user_id text NOT NULL,
  key text NOT NULL,
  response jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS patps_prevent_wipe_policies (
  id uuid PRIMARY KEY,
  enrollment_id uuid NOT NULL REFERENCES patps_management_enrollments(enrollment_id),
  state text NOT NULL,
  requested_by text NOT NULL,
  requested_policy jsonb NOT NULL,
  verified_policy jsonb,
  receipt_digest text,
  acknowledged_at timestamptz,
  verified_at timestamptz,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

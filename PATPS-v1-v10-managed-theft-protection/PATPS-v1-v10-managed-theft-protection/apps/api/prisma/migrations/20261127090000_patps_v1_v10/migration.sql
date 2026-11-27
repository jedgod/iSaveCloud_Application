CREATE TABLE IF NOT EXISTS patps_management_enrollments (
 enrollment_id UUID PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 management_mode TEXT NOT NULL CHECK(management_mode IN ('ANDROID_DEVICE_OWNER','APPLE_SUPERVISED_MDM')),
 status TEXT NOT NULL CHECK(status IN ('PENDING','VERIFIED','REVOKED','FAILED')),
 platform_enrollment_ref TEXT, public_key_pem TEXT, key_fingerprint TEXT,
 attestation JSONB NOT NULL DEFAULT '{}'::jsonb, claimed_capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
 verified_capabilities JSONB NOT NULL DEFAULT '{}'::jsonb, enrolled_at TIMESTAMPTZ, verified_at TIMESTAMPTZ,
 revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS patps_enrollment_owner_device_idx ON patps_management_enrollments(user_id,device_id,status);
CREATE TABLE IF NOT EXISTS patps_commands (
 id UUID PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
 enrollment_id UUID NOT NULL REFERENCES patps_management_enrollments(enrollment_id),
 command TEXT NOT NULL CHECK(command IN ('PREVENT_WIPE','REMOTE_WIPE')),
 state TEXT NOT NULL CHECK(state IN ('PENDING_AUTHORIZATION','QUEUED','LEASED','DELIVERED','ACKNOWLEDGED','RUNNING','COMPLETED','FAILED','EXPIRED','CANCELLED')),
 nonce TEXT NOT NULL UNIQUE, payload JSONB NOT NULL, payload_digest TEXT NOT NULL, result JSONB,
 recovery_case_id TEXT, lease_owner TEXT, lease_until TIMESTAMPTZ, attempts INTEGER NOT NULL DEFAULT 0,
 expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS patps_commands_queue_idx ON patps_commands(state,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS patps_one_active_wipe_per_device ON patps_commands(device_id)
 WHERE command='REMOTE_WIPE' AND state IN ('QUEUED','LEASED','DELIVERED','ACKNOWLEDGED','RUNNING');
CREATE TABLE IF NOT EXISTS patps_idempotency (
 user_id TEXT NOT NULL, key TEXT NOT NULL, response JSONB NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(user_id,key)
);
CREATE TABLE IF NOT EXISTS patps_prevent_wipe_policies (
 id UUID PRIMARY KEY, enrollment_id UUID NOT NULL REFERENCES patps_management_enrollments(enrollment_id),
 state TEXT NOT NULL, requested_by TEXT NOT NULL, requested_policy JSONB NOT NULL,
 verified_policy JSONB, receipt_digest TEXT, acknowledged_at TIMESTAMPTZ, verified_at TIMESTAMPTZ,
 failure_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS patps_agent_nonces (
 enrollment_id UUID NOT NULL REFERENCES patps_management_enrollments(enrollment_id),
 nonce TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(enrollment_id,nonce)
);

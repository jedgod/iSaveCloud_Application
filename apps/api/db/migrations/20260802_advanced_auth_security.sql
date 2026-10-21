-- iSaveCloud advanced authentication: passkeys, trusted devices, risk engine,
-- push-based MFA approval.
-- Adapted from the reference pack to this codebase's real schema: users.id,
-- devices.id, and auth_sessions.id are all TEXT (cuid/uuid-as-text), not
-- UUID, and timestamp columns use TIMESTAMP(3) rather than TIMESTAMPTZ.
BEGIN;

CREATE TABLE IF NOT EXISTS user_passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key BYTEA NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    transports JSONB NOT NULL DEFAULT '[]'::jsonb,
    device_type TEXT,
    backed_up BOOLEAN NOT NULL DEFAULT FALSE,
    friendly_name TEXT,
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMP(3)
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_id
ON user_passkeys(user_id);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    challenge TEXT NOT NULL UNIQUE,
    purpose TEXT NOT NULL,
    expires_at TIMESTAMP(3) NOT NULL,
    consumed_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

ALTER TABLE webauthn_challenges
    DROP CONSTRAINT IF EXISTS webauthn_purpose_check;

ALTER TABLE webauthn_challenges
    ADD CONSTRAINT webauthn_purpose_check
    CHECK (purpose IN ('REGISTRATION', 'AUTHENTICATION'));

CREATE TABLE IF NOT EXISTS trusted_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
    installation_hash TEXT NOT NULL,
    public_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    trust_level TEXT NOT NULL DEFAULT 'STANDARD',
    approved_at TIMESTAMP(3),
    revoked_at TIMESTAMP(3),
    last_seen_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

ALTER TABLE trusted_devices
    DROP CONSTRAINT IF EXISTS trusted_device_level_check;

ALTER TABLE trusted_devices
    ADD CONSTRAINT trusted_device_level_check
    CHECK (trust_level IN ('STANDARD', 'HIGH'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_trusted_device_installation
ON trusted_devices(user_id, installation_hash)
WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS trusted_device_approval_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requesting_session_id TEXT REFERENCES auth_sessions(id) ON DELETE CASCADE,
    requesting_device_name TEXT,
    requesting_ip TEXT,
    requesting_country TEXT,
    approval_token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'PENDING',
    expires_at TIMESTAMP(3) NOT NULL,
    approved_by_trusted_device_id TEXT REFERENCES trusted_devices(id),
    approved_at TIMESTAMP(3),
    denied_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

ALTER TABLE trusted_device_approval_requests
    DROP CONSTRAINT IF EXISTS trusted_device_approval_status_check;

ALTER TABLE trusted_device_approval_requests
    ADD CONSTRAINT trusted_device_approval_status_check
    CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED'));

CREATE INDEX IF NOT EXISTS idx_trusted_approval_user
ON trusted_device_approval_requests(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS auth_risk_events (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES auth_sessions(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    score_delta INTEGER NOT NULL,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_risk_events_user
ON auth_risk_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS auth_risk_assessments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES auth_sessions(id) ON DELETE CASCADE,
    total_score INTEGER NOT NULL,
    decision TEXT NOT NULL,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    ip_address TEXT,
    country_code TEXT,
    device_fingerprint_hash TEXT,
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

ALTER TABLE auth_risk_assessments
    DROP CONSTRAINT IF EXISTS auth_risk_decision_check;

ALTER TABLE auth_risk_assessments
    ADD CONSTRAINT auth_risk_decision_check
    CHECK (decision IN ('ALLOW', 'STEP_UP', 'BLOCK'));

CREATE TABLE IF NOT EXISTS push_mfa_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    trusted_device_id TEXT REFERENCES trusted_devices(id) ON DELETE CASCADE,
    expo_push_token TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS push_mfa_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requesting_session_id TEXT REFERENCES auth_sessions(id) ON DELETE CASCADE,
    requesting_device_name TEXT,
    requesting_ip TEXT,
    requesting_country TEXT,
    challenge_token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'PENDING',
    expires_at TIMESTAMP(3) NOT NULL,
    approved_by_push_device_id TEXT REFERENCES push_mfa_devices(id),
    approved_at TIMESTAMP(3),
    denied_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

-- requesting_device_name/ip/country were not in the reference pack's table
-- definition even though its own approval-screen UI expects them; added so
-- the approver can see what they're approving before the DB is queried.
ALTER TABLE push_mfa_challenges
    ADD COLUMN IF NOT EXISTS requesting_device_name TEXT;
ALTER TABLE push_mfa_challenges
    ADD COLUMN IF NOT EXISTS requesting_ip TEXT;
ALTER TABLE push_mfa_challenges
    ADD COLUMN IF NOT EXISTS requesting_country TEXT;

-- Tracks whether the polling/requesting device has already exchanged this
-- approved challenge for a session, so repeated polls after approval don't
-- mint a new session on every request.
ALTER TABLE push_mfa_challenges
    ADD COLUMN IF NOT EXISTS session_issued_at TIMESTAMP(3);

ALTER TABLE push_mfa_challenges
    DROP CONSTRAINT IF EXISTS push_mfa_status_check;

ALTER TABLE push_mfa_challenges
    ADD CONSTRAINT push_mfa_status_check
    CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED'));

CREATE INDEX IF NOT EXISTS idx_push_mfa_challenges_user
ON push_mfa_challenges(user_id, created_at DESC);

COMMIT;

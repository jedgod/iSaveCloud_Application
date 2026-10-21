-- iSaveCloud MFA production hardening
-- Adapted from the MFA hardening pack to this codebase's real schema:
--   * users.id / auth_sessions."userId" are TEXT (cuid), not UUID
--   * the session table is auth_sessions, not user_sessions
--   * timestamp columns in this codebase use TIMESTAMP(3), not TIMESTAMPTZ
BEGIN;

CREATE TABLE IF NOT EXISTS user_mfa_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    method VARCHAR(20) NOT NULL DEFAULT 'TOTP',
    totp_secret_ciphertext TEXT,
    totp_secret_iv TEXT,
    totp_secret_tag TEXT,
    encryption_key_version INTEGER NOT NULL DEFAULT 1,
    enrolled_at TIMESTAMP(3),
    last_verified_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

ALTER TABLE user_mfa_settings
    ADD COLUMN IF NOT EXISTS encryption_key_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS user_mfa_recovery_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_mfa_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    challenge_hash TEXT NOT NULL,
    expires_at TIMESTAMP(3) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed_at TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_mfa_recovery_codes_user_id
ON user_mfa_recovery_codes(user_id);

CREATE INDEX IF NOT EXISTS idx_auth_mfa_challenges_user_id
ON auth_mfa_challenges(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_mfa_challenges_hash
ON auth_mfa_challenges(challenge_hash);

ALTER TABLE user_mfa_settings
    DROP CONSTRAINT IF EXISTS user_mfa_method_check;

ALTER TABLE user_mfa_settings
    ADD CONSTRAINT user_mfa_method_check
    CHECK (method IN ('TOTP'));

ALTER TABLE auth_mfa_challenges
    DROP CONSTRAINT IF EXISTS mfa_attempts_nonnegative;

ALTER TABLE auth_mfa_challenges
    ADD CONSTRAINT mfa_attempts_nonnegative
    CHECK (attempts >= 0);

ALTER TABLE auth_mfa_challenges
    DROP CONSTRAINT IF EXISTS mfa_expiry_after_creation;

ALTER TABLE auth_mfa_challenges
    ADD CONSTRAINT mfa_expiry_after_creation
    CHECK (expires_at > created_at);

ALTER TABLE user_mfa_recovery_codes
    DROP CONSTRAINT IF EXISTS unique_user_recovery_code_hash;

ALTER TABLE user_mfa_recovery_codes
    ADD CONSTRAINT unique_user_recovery_code_hash
    UNIQUE (user_id, code_hash);

-- Recent-auth / step-up infrastructure lives on the existing session table.
-- Defensive CREATE in case this migration runs before the app has ever
-- lazily bootstrapped auth_sessions (matches ensureSessionSchema in auth.js).
CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL,
    refresh_token_hash TEXT NOT NULL,
    refresh_token_family_id TEXT NOT NULL,
    refresh_token_version INTEGER NOT NULL DEFAULT 1,
    expires_at TIMESTAMP(3) NOT NULL,
    revoked_at TIMESTAMP(3),
    reuse_detected_at TIMESTAMP(3),
    user_agent TEXT,
    ip_address TEXT,
    last_used_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE auth_sessions
    ADD COLUMN IF NOT EXISTS authenticated_at TIMESTAMP(3);

ALTER TABLE auth_sessions
    ADD COLUMN IF NOT EXISTS password_verified_at TIMESTAMP(3);

ALTER TABLE auth_sessions
    ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMP(3);

ALTER TABLE auth_sessions
    ADD COLUMN IF NOT EXISTS last_step_up_at TIMESTAMP(3);

COMMIT;

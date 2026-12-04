-- Single-use TOTP codes and per-user step-up failure lockout (additive, idempotent).
-- Prepared for review; not applied to any production database. The API also creates these tables lazily (CREATE IF NOT EXISTS).
BEGIN;

CREATE TABLE IF NOT EXISTS user_totp_used_codes (
    user_id   TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    used_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, code_hash)
);
CREATE INDEX IF NOT EXISTS user_totp_used_codes_used_at_idx ON user_totp_used_codes (used_at);

CREATE TABLE IF NOT EXISTS user_step_up_failures (
    user_id           TEXT PRIMARY KEY,
    failures          INTEGER NOT NULL DEFAULT 0,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until      TIMESTAMPTZ
);

COMMIT;

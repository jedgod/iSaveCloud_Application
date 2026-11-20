-- v8.3 phase 2: token-specific revocation. Additive and idempotent.
-- Access tokens carry a `jti`; a row here makes that ONE token invalid immediately, without ending the session.
-- Rows only need to live until the token would have expired anyway (purge with scripts/purge-revoked-tokens.js).
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti TEXT PRIMARY KEY,
  user_id TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_by TEXT,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS revoked_tokens_expiry_idx ON revoked_tokens (expires_at);

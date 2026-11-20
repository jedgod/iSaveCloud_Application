-- v8.3 phase 2: cryptographic device identity. Additive and idempotent.
-- The device holds a private key (hardware-backed where available) that NEVER leaves it; the server stores only the
-- public key and verifies signatures over single-use challenges.

CREATE TABLE IF NOT EXISTS device_keys (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  public_key TEXT NOT NULL,                 -- base64 SPKI DER, EC P-256 only
  algorithm TEXT NOT NULL DEFAULT 'ES256',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT
);
-- At most one ACTIVE key per device; rotation revokes the old one in the same transaction.
CREATE UNIQUE INDEX IF NOT EXISTS device_keys_one_active_per_device ON device_keys (device_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS device_keys_user_idx ON device_keys (user_id);

-- Single-use, short-lived challenges bound to user + session + device + action.
CREATE TABLE IF NOT EXISTS device_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  nonce TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_challenges_session_idx ON device_challenges (session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS device_challenges_expiry_idx ON device_challenges (expires_at);

-- How strongly a session is tied to a device, and which kind of client created it (set by the server at login).
--   binding_strength: none | weak (installation id only) | key (proof of possession of an enrolled key)
--   client_kind:      web | mobile | NULL (sessions created before this migration must sign in again for sensitive actions)
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS binding_strength TEXT NOT NULL DEFAULT 'none';
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS client_kind TEXT;

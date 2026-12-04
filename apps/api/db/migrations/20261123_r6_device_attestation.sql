-- R6 device attestation: per-device signing keys, single-use enrollment challenges, signed-request nonces, audit.
-- ADDITIVE ONLY. Rehearse on a disposable PostgreSQL database first; do not run on production without approval.
CREATE TABLE IF NOT EXISTS r6_device_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('android','ios')),
  public_key_pem text NOT NULL,
  key_fingerprint text NOT NULL,
  provider_key_id text,
  attestation_evidence_hash text NOT NULL,
  sign_counter bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_reason text,
  UNIQUE (device_id, key_fingerprint)
);
CREATE UNIQUE INDEX IF NOT EXISTS r6_one_active_device_key ON r6_device_keys(device_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS r6_device_keys_user ON r6_device_keys(user_id);

CREATE TABLE IF NOT EXISTS r6_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nonce_hash text NOT NULL UNIQUE,
  user_id text NOT NULL,
  device_id text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('enroll','rotate')),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS r6_challenges_expiry ON r6_challenges(expires_at);

CREATE TABLE IF NOT EXISTS r6_request_nonces (
  key_id uuid NOT NULL REFERENCES r6_device_keys(id) ON DELETE CASCADE,
  nonce_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, nonce_hash)
);
CREATE INDEX IF NOT EXISTS r6_request_nonces_age ON r6_request_nonces(created_at);

CREATE TABLE IF NOT EXISTS r6_audit (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  device_id text NOT NULL,
  action text NOT NULL,
  outcome text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS r6_audit_device_time ON r6_audit(device_id, at DESC);

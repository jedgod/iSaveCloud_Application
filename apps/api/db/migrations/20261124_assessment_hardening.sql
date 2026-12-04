-- Shared protection state for all API replicas. Apply before production rollout.
ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS api_rate_limits (
  key TEXT NOT NULL, window_start TIMESTAMPTZ NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY(key, window_start)
);
CREATE TABLE IF NOT EXISTS auth_login_failures (
  account_key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS devices_registration_request
  ON devices ("userId", (registration_metadata->>'registrationCode'))
  WHERE registration_metadata->>'registrationCode' IS NOT NULL;
ALTER TABLE IF EXISTS format_protection_policies ADD COLUMN IF NOT EXISTS proof_basis TEXT;

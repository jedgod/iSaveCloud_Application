-- Per-device protection settings (Protection Center > Device Protection Settings).
-- One row per device holds what the owner asked for ("desired") plus the last report the enrolled device agent sent back about what it actually applied.
-- ADDITIVE ONLY. Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.
CREATE TABLE IF NOT EXISTS device_protection_settings (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  agent_report jsonb,
  agent_reported_at timestamptz,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_protection_settings_user_idx ON device_protection_settings(user_id);

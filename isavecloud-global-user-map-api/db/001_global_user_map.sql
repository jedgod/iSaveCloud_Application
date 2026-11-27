BEGIN;

-- The map stores country-level geography only. It intentionally has no address,
-- latitude, longitude, IP address, email, or phone fields.
CREATE TABLE IF NOT EXISTS admin_user_geo (
  user_id TEXT PRIMARY KEY,
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  country_name TEXT NOT NULL,
  region_code TEXT NOT NULL CHECK (region_code IN (
    'NORTH_AMERICA','LATIN_AMERICA','EUROPE','WEST_AFRICA','EAST_AFRICA',
    'CENTRAL_AFRICA','SOUTHERN_AFRICA','MIDDLE_EAST','SOUTH_ASIA',
    'EAST_ASIA','SOUTHEAST_ASIA','OCEANIA','OTHER'
  )),
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active','invited','suspended','closed')),
  plan_code TEXT NOT NULL DEFAULT 'free',
  country_verified BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS admin_user_geo_country_created_idx ON admin_user_geo(country_code, created_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS admin_user_geo_region_created_idx ON admin_user_geo(region_code, created_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS admin_user_geo_status_plan_idx ON admin_user_geo(account_status, plan_code) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS admin_security_events (
  event_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_security_events_user_time_idx ON admin_security_events(user_id, occurred_at);

CREATE TABLE IF NOT EXISTS admin_storage_snapshots (
  user_id TEXT NOT NULL,
  used_bytes BIGINT NOT NULL CHECK (used_bytes >= 0),
  quota_bytes BIGINT NOT NULL CHECK (quota_bytes >= 0),
  captured_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, captured_at)
);
CREATE INDEX IF NOT EXISTS admin_storage_snapshot_latest_idx ON admin_storage_snapshots(captured_at DESC);

CREATE TABLE IF NOT EXISTS admin_billing_snapshots (
  user_id TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  subscription_status TEXT NOT NULL,
  mrr_cents BIGINT NOT NULL DEFAULT 0 CHECK (mrr_cents >= 0),
  captured_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, captured_at)
);
CREATE INDEX IF NOT EXISTS admin_billing_snapshot_latest_idx ON admin_billing_snapshots(captured_at DESC);

CREATE TABLE IF NOT EXISTS admin_support_cases (
  case_id TEXT PRIMARY KEY,
  user_id TEXT,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS admin_support_cases_status_time_idx ON admin_support_cases(status, created_at);

CREATE TABLE IF NOT EXISTS admin_audit_events (
  event_id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'success',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_events_time_idx ON admin_audit_events(occurred_at DESC);

CREATE TABLE IF NOT EXISTS admin_file_events (
  event_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  sharing_scope TEXT NOT NULL DEFAULT 'private',
  scan_state TEXT NOT NULL DEFAULT 'clean',
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_file_events_user_time_idx ON admin_file_events(user_id, occurred_at);

CREATE TABLE IF NOT EXISTS admin_device_sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  trusted BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_device_sessions_user_idx ON admin_device_sessions(user_id, active, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS admin_integrations (
  integration_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('connected','degraded','disconnected')),
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_webhook_events (
  event_id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  delivery_state TEXT NOT NULL CHECK (delivery_state IN ('delivered','failed','retrying')),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_webhook_events_time_idx ON admin_webhook_events(attempted_at DESC);

CREATE TABLE IF NOT EXISTS admin_system_health (
  service_name TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('operational','degraded','outage','maintenance')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  detail TEXT
);

CREATE TABLE IF NOT EXISTS admin_region_support_coverage (
  region_code TEXT PRIMARY KEY,
  staffed BOOLEAN NOT NULL DEFAULT FALSE,
  staffed_hours_weekly INTEGER NOT NULL DEFAULT 0 CHECK (staffed_hours_weekly >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO admin_region_support_coverage(region_code) VALUES
  ('NORTH_AMERICA'),('LATIN_AMERICA'),('EUROPE'),('WEST_AFRICA'),('EAST_AFRICA'),
  ('CENTRAL_AFRICA'),('SOUTHERN_AFRICA'),('MIDDLE_EAST'),('SOUTH_ASIA'),
  ('EAST_ASIA'),('SOUTHEAST_ASIA'),('OCEANIA'),('OTHER')
ON CONFLICT(region_code) DO NOTHING;

COMMIT;

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  price_cents INTEGER NOT NULL DEFAULT 0,
  storage_gb INTEGER NOT NULL,
  device_limit INTEGER,
  recovery_case_limit INTEGER,
  is_active BOOLEAN DEFAULT true
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_id TEXT REFERENCES plans(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_start TIMESTAMP;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_end TIMESTAMP;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'trialing';
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT now();

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_id TEXT REFERENCES plans(id),
  provider TEXT DEFAULT 'revenuecat',
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  status TEXT NOT NULL,
  current_period_start TIMESTAMP,
  current_period_end TIMESTAMP,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

INSERT INTO plans (id, name, tier, price_cents, storage_gb, device_limit, recovery_case_limit)
VALUES
  ('basic_trial', 'Basic Trial', 'BASIC', 0, 3, 1, 1),
  ('personal', 'Personal Use', 'PERSONAL', 999, 10, 5, 5),
  ('professional', 'Professional & Small Teams', 'PROFESSIONAL', 2999, 20, 25, 25),
  ('enterprise', 'Agencies & Organizations', 'ENTERPRISE', 9999, 110, NULL, NULL)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  tier = EXCLUDED.tier,
  price_cents = EXCLUDED.price_cents,
  storage_gb = EXCLUDED.storage_gb,
  device_limit = EXCLUDED.device_limit,
  recovery_case_limit = EXCLUDED.recovery_case_limit,
  is_active = true;

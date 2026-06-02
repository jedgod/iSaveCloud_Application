CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  revenuecat_product_id TEXT UNIQUE NOT NULL,
  revenuecat_entitlement TEXT UNIQUE NOT NULL,
  price_cents INTEGER NOT NULL,
  storage_gb INTEGER NOT NULL,
  device_limit INTEGER,
  recovery_case_limit INTEGER,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES billing_plans(id),
  revenuecat_customer_id TEXT,
  revenuecat_product_id TEXT,
  revenuecat_entitlement TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  current_period_start TIMESTAMP,
  current_period_end TIMESTAMP,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

ALTER TABLE users
ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'trial',
ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'trialing',
ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMP DEFAULT now(),
ADD COLUMN IF NOT EXISTS trial_expires_at TIMESTAMP DEFAULT (now() + interval '30 days'),
ADD COLUMN IF NOT EXISTS storage_limit_gb INTEGER DEFAULT 3,
ADD COLUMN IF NOT EXISTS max_devices INTEGER DEFAULT 1,
ADD COLUMN IF NOT EXISTS max_recovery_cases INTEGER DEFAULT 1,
ADD COLUMN IF NOT EXISTS revenuecat_customer_id TEXT;

INSERT INTO billing_plans (
  id,
  name,
  revenuecat_product_id,
  revenuecat_entitlement,
  price_cents,
  storage_gb,
  device_limit,
  recovery_case_limit
)
VALUES
(
  'basic',
  'Basic Plan',
  'isavecloud_basic_monthly',
  'basic_access',
  1999,
  10,
  5,
  5
),
(
  'pro',
  'Professional & Small Teams',
  'isavecloud_pro_monthly',
  'pro_access',
  2999,
  20,
  25,
  25
),
(
  'enterprise',
  'Agencies & Organizations',
  'isavecloud_enterprise_monthly',
  'enterprise_access',
  9999,
  110,
  NULL,
  NULL
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  revenuecat_product_id = EXCLUDED.revenuecat_product_id,
  revenuecat_entitlement = EXCLUDED.revenuecat_entitlement,
  price_cents = EXCLUDED.price_cents,
  storage_gb = EXCLUDED.storage_gb,
  device_limit = EXCLUDED.device_limit,
  recovery_case_limit = EXCLUDED.recovery_case_limit;

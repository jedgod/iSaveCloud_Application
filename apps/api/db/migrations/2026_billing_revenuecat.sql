-- SUPERSEDED. The billing tables are defined by 20260531_billing_industrial_v2.sql (billing_plans with pricing columns,
-- user_subscriptions with user_id TEXT) and the subscription ledger actually used by the API is `subscriptions`
-- (created by the application bootstrap, written only by lib/billing-reconcile.js).
--
-- This file previously also created a different `billing_plans` and a `user_subscriptions` whose user_id was
-- `UUID REFERENCES users(id)`. users.id is TEXT, so that statement could never succeed, and the two table designs
-- conflicted with the industrial_v2 migration. Those CREATE TABLE / seed statements were removed; only the idempotent
-- users-column additions remain, because application code reads these columns.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'trial',
  ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'trialing',
  ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMP DEFAULT now(),
  ADD COLUMN IF NOT EXISTS trial_expires_at TIMESTAMP DEFAULT (now() + interval '30 days'),
  ADD COLUMN IF NOT EXISTS storage_limit_gb INTEGER DEFAULT 3,
  ADD COLUMN IF NOT EXISTS max_devices INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_recovery_cases INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS revenuecat_customer_id TEXT;

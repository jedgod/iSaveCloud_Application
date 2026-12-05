-- Integrated Lost Mode, Proximity Security & Subscription Policy (4 Dec 2026).
-- Requires the billing columns (2026_billing_revenuecat.sql) and R7 (20261124_r7_zero_trust.sql) for the audit chain.
-- Rehearse on a disposable PostgreSQL database first; do not run on a shared or production database without a verified backup and approval.
-- Idempotent: every statement can be re-run.
--
-- What this changes:
--   1. Plan limits follow the billing page (policy section 2): Free 1 device / 1 case / 0.5 GB, Basic 2 / 2, Pro 3 / 3.
--      Storage columns become NUMERIC so 0.5 GB can be stored. Only accounts still at the OLD default limit are moved; a limit set
--      by staff is left alone. Nothing is deleted: an account above its new limit keeps every device, case and file, and only
--      new ones above the limit are refused.
--   2. The Free trial is 15 days (policy 7.1). EVERY current trial is shortened to 15 days from its own start (product owner's
--      decision, 4 Dec 2026); an account whose 15 days have already passed is suspended at once. Each change is recorded in
--      trial_lifecycle_events. 20-day trials only through an approved trial_campaigns row.
--   3. New tables: trial_campaigns, trial_lifecycle_events, lost_mode_policy_settings, lost_mode_authorization_decisions,
--      device_location_observations.
--
-- Rollback: db/rollback/20261211_lost_mode_subscription_policy.rollback.sql (the shortened trial dates are restored from
-- trial_lifecycle_events; the limits are not raised back automatically).

-- 1. Plan limits ---------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('plans') IS NOT NULL THEN
    ALTER TABLE plans ALTER COLUMN storage_gb TYPE NUMERIC USING storage_gb::numeric;
    UPDATE plans SET storage_gb = 0.5 WHERE id = 'free';
    UPDATE plans SET device_limit = 2, recovery_case_limit = 2 WHERE id = 'basic';
    UPDATE plans SET device_limit = 3, recovery_case_limit = 3 WHERE id = 'pro';
  END IF;
  IF to_regclass('billing_plans') IS NOT NULL THEN
    ALTER TABLE billing_plans ALTER COLUMN storage_gb TYPE NUMERIC USING storage_gb::numeric;
    UPDATE billing_plans SET storage_gb = 0.5 WHERE id = 'free';
    UPDATE billing_plans SET device_limit = 2, recovery_case_limit = 2 WHERE id = 'basic';
    UPDATE billing_plans SET device_limit = 3, recovery_case_limit = 3 WHERE id = 'pro';
  END IF;
END $$;

ALTER TABLE users ALTER COLUMN storage_limit_gb TYPE NUMERIC USING storage_limit_gb::numeric;
ALTER TABLE users ALTER COLUMN storage_limit_gb SET DEFAULT 0.5;
UPDATE users SET storage_limit_gb = 0.5 WHERE COALESCE(plan_id, plan, 'free') IN ('free', 'trial', 'basic_trial') AND storage_limit_gb = 3;
UPDATE users SET max_devices = 2 WHERE COALESCE(plan_id, plan) IN ('basic', 'personal') AND max_devices = 5;
UPDATE users SET max_devices = 3 WHERE COALESCE(plan_id, plan) IN ('pro', 'professional') AND max_devices = 25;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'max_recovery_cases') THEN
    -- 1 was the column default for every account, paid or not; 5 / 25 were the old plan limits.
    UPDATE users SET max_recovery_cases = 2 WHERE COALESCE(plan_id, plan) IN ('basic', 'personal') AND max_recovery_cases IN (1, 5);
    UPDATE users SET max_recovery_cases = 3 WHERE COALESCE(plan_id, plan) IN ('pro', 'professional') AND max_recovery_cases IN (1, 25);
  END IF;
END $$;

-- 2. Trial lifecycle -----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trial_campaigns (
  code text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{3,64}$'),
  trial_days integer NOT NULL CHECK (trial_days IN (15, 20)),
  description text,
  active boolean NOT NULL DEFAULT true,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  approved_by text,            -- staff user id; a campaign without an approval grants nothing
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS trial_lifecycle_events (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('TRIAL_STARTED', 'TRIAL_SHORTENED', 'TRIAL_EXTENDED', 'TRIAL_EXPIRED', 'TRIAL_CONVERTED')),
  trial_started_at timestamptz,
  trial_expires_at timestamptz,
  previous_expires_at timestamptz,
  campaign_code text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trial_lifecycle_events_user ON trial_lifecycle_events (user_id, created_at DESC);

ALTER TABLE users ALTER COLUMN trial_expires_at SET DEFAULT (now() + interval '15 days');

-- Shorten every current trial to 15 days from its start. Recorded first, so the rollback can restore the old dates.
INSERT INTO trial_lifecycle_events (user_id, event_type, trial_started_at, trial_expires_at, previous_expires_at, details)
SELECT u.id::text, 'TRIAL_SHORTENED', COALESCE(u.trial_started_at, u.trial_start), COALESCE(u.trial_started_at, u.trial_start) + interval '15 days',
       COALESCE(u.trial_expires_at, u.trial_end), jsonb_build_object('policy', '2026-12-04 Integrated Lost Mode & Subscription Policy', 'trialDays', 15)
  FROM users u
 WHERE COALESCE(u.plan_id, u.plan, 'free') IN ('free', 'trial', 'basic_trial')
   AND COALESCE(u.trial_started_at, u.trial_start) IS NOT NULL
   AND COALESCE(u.trial_expires_at, u.trial_end) > COALESCE(u.trial_started_at, u.trial_start) + interval '15 days'
   AND NOT EXISTS (SELECT 1 FROM trial_lifecycle_events e WHERE e.user_id = u.id::text AND e.event_type = 'TRIAL_SHORTENED');

UPDATE users u
   SET trial_expires_at = COALESCE(u.trial_started_at, u.trial_start) + interval '15 days',
       trial_end = COALESCE(u.trial_started_at, u.trial_start) + interval '15 days'
 WHERE COALESCE(u.plan_id, u.plan, 'free') IN ('free', 'trial', 'basic_trial')
   AND COALESCE(u.trial_started_at, u.trial_start) IS NOT NULL
   AND COALESCE(u.trial_expires_at, u.trial_end) > COALESCE(u.trial_started_at, u.trial_start) + interval '15 days';

-- 3. Lost Mode policy ----------------------------------------------------------------------------------------------------------
-- Proximity threshold per account. Pro / Enterprise only; never below the 5-mile default (that would weaken the policy).
CREATE TABLE IF NOT EXISTS lost_mode_policy_settings (
  user_id text PRIMARY KEY,
  threshold_miles numeric(4,1) NOT NULL CHECK (threshold_miles >= 5 AND threshold_miles <= 10),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A location fix the initiating device submitted with a Lost Mode request (the target's fixes stay in device_locations).
CREATE TABLE IF NOT EXISTS device_location_observations (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  device_id text,
  role text NOT NULL CHECK (role IN ('LOST_MODE_INITIATOR')),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m double precision,
  recorded_at timestamptz,
  source text,
  provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_device_location_observations_user ON device_location_observations (user_id, created_at DESC);

-- Every authorize and activate decision, approved or not. Also appended to the tamper-evident r7.audit_chain.
CREATE TABLE IF NOT EXISTS lost_mode_authorization_decisions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  target_device_id text NOT NULL,
  initiator_device_id text,
  phase text NOT NULL CHECK (phase IN ('authorize', 'activate')),
  decision text NOT NULL CHECK (decision IN ('APPROVED', 'REQUIRES_VERIFICATION', 'BLOCKED')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  checks jsonb NOT NULL DEFAULT '{}'::jsonb,
  proximity jsonb NOT NULL DEFAULT '{}'::jsonb,
  entitlement jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider text,
  command_id text,
  idempotency_key text,
  initiator_observation_id text REFERENCES device_location_observations(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lost_mode_decisions_target ON lost_mode_authorization_decisions (user_id, target_device_id, created_at DESC);
-- Decisions are evidence: append-only.
CREATE OR REPLACE FUNCTION lost_mode_decisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'lost_mode_authorization_decisions is append-only';
END $$;
DROP TRIGGER IF EXISTS trg_lost_mode_decisions_append_only ON lost_mode_authorization_decisions;
CREATE TRIGGER trg_lost_mode_decisions_append_only BEFORE UPDATE OR DELETE ON lost_mode_authorization_decisions
  FOR EACH ROW EXECUTE FUNCTION lost_mode_decisions_append_only();

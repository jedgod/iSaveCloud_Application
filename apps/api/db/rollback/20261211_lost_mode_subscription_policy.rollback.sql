-- Rollback for db/migrations/20261211_lost_mode_subscription_policy.sql.
-- Restores the trial end dates that the migration shortened (from trial_lifecycle_events) and removes the Lost Mode policy tables.
-- Plan limits are NOT raised back automatically: restore them deliberately if the old limits are wanted again.
-- Dropping lost_mode_authorization_decisions discards decision records; their r7.audit_chain entries remain.

UPDATE users u
   SET trial_expires_at = e.previous_expires_at,
       trial_end = e.previous_expires_at
  FROM trial_lifecycle_events e
 WHERE e.user_id = u.id::text AND e.event_type = 'TRIAL_SHORTENED' AND e.previous_expires_at IS NOT NULL
   AND COALESCE(u.plan_id, u.plan, 'free') IN ('free', 'trial', 'basic_trial');

ALTER TABLE users ALTER COLUMN trial_expires_at SET DEFAULT (now() + interval '30 days');

DROP TABLE IF EXISTS lost_mode_authorization_decisions;
DROP FUNCTION IF EXISTS lost_mode_decisions_append_only();
DROP TABLE IF EXISTS device_location_observations;
DROP TABLE IF EXISTS lost_mode_policy_settings;
DROP TABLE IF EXISTS trial_lifecycle_events;
DROP TABLE IF EXISTS trial_campaigns;

BEGIN;

-- User-owned automations. Rows are never physically deleted: "delete" is a soft state change.
CREATE TABLE IF NOT EXISTS user_automations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('theft','sim','backup','login','recovery')),
  title VARCHAR(120) NOT NULL,
  detail VARCHAR(300) NOT NULL DEFAULT '',
  state VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','PAUSED','ARCHIVED','DELETED')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  escalated_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_automations_owner ON user_automations(user_id, state, updated_at DESC);

-- Run records are evidence: they can change status but can never be deleted.
CREATE TABLE IF NOT EXISTS user_automation_runs (
  id TEXT PRIMARY KEY,
  automation_id TEXT NOT NULL REFERENCES user_automations(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','EXECUTED','FAILED','CANCELLED')),
  origin VARCHAR(20) NOT NULL DEFAULT 'RETRY' CHECK (origin IN ('TRIGGER','RETRY','MANUAL')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_automation_runs_auto ON user_automation_runs(automation_id, created_at DESC);

-- High-risk changes wait here until a different person with the approval permission decides.
CREATE TABLE IF NOT EXISTS user_automation_approvals (
  id TEXT PRIMARY KEY,
  automation_id TEXT NOT NULL REFERENCES user_automations(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL,
  action VARCHAR(40) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','FAILED')),
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  decision_note VARCHAR(300),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_automation_approvals_status ON user_automation_approvals(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_automation_approvals_one_pending ON user_automation_approvals(automation_id, action) WHERE status = 'PENDING';

-- Append-only audit trail of every attempt (successful, denied or failed).
CREATE TABLE IF NOT EXISTS user_automation_audit (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  automation_id TEXT,
  run_id TEXT,
  approval_id TEXT,
  actor_id TEXT NOT NULL,
  actor_role VARCHAR(40),
  action VARCHAR(60) NOT NULL,
  outcome VARCHAR(30) NOT NULL CHECK (outcome IN ('SUCCESS','DENIED','FAILED','PENDING_APPROVAL','UNAVAILABLE')),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_automation_audit_auto ON user_automation_audit(automation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_automation_audit_user ON user_automation_audit(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION user_automation_records_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% records cannot be % (append-only evidence)', TG_TABLE_NAME, lower(TG_OP) USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_user_automation_audit_immutable ON user_automation_audit;
CREATE TRIGGER trg_user_automation_audit_immutable
  BEFORE UPDATE OR DELETE ON user_automation_audit
  FOR EACH ROW EXECUTE FUNCTION user_automation_records_immutable();
DROP TRIGGER IF EXISTS trg_user_automation_audit_truncate ON user_automation_audit;
CREATE TRIGGER trg_user_automation_audit_truncate
  BEFORE TRUNCATE ON user_automation_audit
  FOR EACH STATEMENT EXECUTE FUNCTION user_automation_records_immutable();
DROP TRIGGER IF EXISTS trg_user_automation_runs_no_delete ON user_automation_runs;
CREATE TRIGGER trg_user_automation_runs_no_delete
  BEFORE DELETE ON user_automation_runs
  FOR EACH ROW EXECUTE FUNCTION user_automation_records_immutable();
DROP TRIGGER IF EXISTS trg_user_automations_no_delete ON user_automations;
CREATE TRIGGER trg_user_automations_no_delete
  BEFORE DELETE ON user_automations
  FOR EACH ROW EXECUTE FUNCTION user_automation_records_immutable();

-- A run only counts as executed when its registered action handler confirmed completion; being queued is not enough.
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS handler VARCHAR(60);
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_automation_runs_executed_confirmed' AND conrelid = 'user_automation_runs'::regclass) THEN
    ALTER TABLE user_automation_runs ADD CONSTRAINT user_automation_runs_executed_confirmed
      CHECK (status <> 'EXECUTED' OR (handler IS NOT NULL AND confirmed_at IS NOT NULL)) NOT VALID;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_user_automation_runs_user_time ON user_automation_runs(user_id, created_at DESC);

-- Evidence for each stage of a run. Only real events fill these; an empty value means "not recorded", never "assumed".
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS device_id TEXT;
CREATE INDEX IF NOT EXISTS idx_user_automation_audit_user_time ON user_automation_audit(user_id, created_at DESC);

-- Personal workflows built in the Workflow Builder. A workflow is tested and its permissions acknowledged before it can be activated.
CREATE TABLE IF NOT EXISTS user_automation_workflows (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(300) NOT NULL DEFAULT '',
  definition JSONB NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','PAUSED','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1,
  tested_version INTEGER,
  tested_at TIMESTAMPTZ,
  acknowledged_permissions JSONB,
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_automation_workflows_owner ON user_automation_workflows(user_id, status, updated_at DESC);

-- Personal automation preferences. One row per user; the service validates every value before it is stored.
CREATE TABLE IF NOT EXISTS user_automation_settings (
  user_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Authorizations: high-impact actions wait here until the right person explicitly approves them with fresh verification.
--  PERSONAL: the account owner confirms (for example before a workflow with sensitive actions is enabled).
--  TRUSTED_CONTACT: a verified account holder the owner named confirms their part of a recovery process.
-- Decided rows can never be changed or deleted, so they are the approval history.
CREATE TABLE IF NOT EXISTS user_authorizations (
  id TEXT PRIMARY KEY,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('PERSONAL','TRUSTED_CONTACT')),
  action VARCHAR(40) NOT NULL CHECK (action IN ('ENABLE_WORKFLOW','CONTACT_RECOVERY_CONFIRMATION')),
  owner_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  title VARCHAR(160) NOT NULL,
  requesting_workflow VARCHAR(160),
  workflow_id TEXT,
  device_id TEXT,
  device_name VARCHAR(120),
  reason VARCHAR(300) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  verification VARCHAR(40) NOT NULL DEFAULT 'RECENT_SIGN_IN_OR_MFA',
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','CANCELLED')),
  decided_by TEXT,
  decision_note VARCHAR(300),
  decided_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_authorizations_personal_self CHECK (kind <> 'PERSONAL' OR approver_id = owner_id),
  CONSTRAINT user_authorizations_contact_other CHECK (kind <> 'TRUSTED_CONTACT' OR approver_id <> owner_id)
);
CREATE INDEX IF NOT EXISTS idx_user_authorizations_approver ON user_authorizations(approver_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_authorizations_owner ON user_authorizations(owner_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_authorizations_one_pending_workflow ON user_authorizations(workflow_id, action) WHERE status = 'PENDING' AND workflow_id IS NOT NULL;

CREATE OR REPLACE FUNCTION user_authorization_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'user_authorizations records cannot be deleted (approval history)' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'a decided authorization cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_user_authorizations_guard ON user_authorizations;
CREATE TRIGGER trg_user_authorizations_guard
  BEFORE UPDATE OR DELETE ON user_authorizations
  FOR EACH ROW EXECUTE FUNCTION user_authorization_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- Automation engine: events, executions, steps, state transitions and in-app notifications.
-- Runs are the single execution record read by the dashboard, History and the worker.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE user_automation_runs ALTER COLUMN automation_id DROP NOT NULL;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS workflow_id TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS workflow_version INTEGER;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS workflow_snapshot JSONB;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS event_id TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS retry_of TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS idempotency_root TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS lease_owner TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS retry_delay_seconds INTEGER NOT NULL DEFAULT 300;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS sensitive BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS approval_id TEXT;
ALTER TABLE user_automation_runs ADD COLUMN IF NOT EXISTS error_code VARCHAR(60);
DO $$
DECLARE name TEXT;
BEGIN
  FOR name IN SELECT conname FROM pg_constraint WHERE conrelid = 'user_automation_runs'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%PENDING%RUNNING%' AND conname NOT IN ('user_automation_runs_state', 'user_automation_runs_state_v2') LOOP
    EXECUTE format('ALTER TABLE user_automation_runs DROP CONSTRAINT %I', name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname IN ('user_automation_runs_state', 'user_automation_runs_state_v2') AND conrelid = 'user_automation_runs'::regclass) THEN
    ALTER TABLE user_automation_runs ADD CONSTRAINT user_automation_runs_state CHECK (status IN ('PENDING','RUNNING','EXECUTED','FAILED','CANCELLED','AWAITING_APPROVAL','REJECTED','EXPIRED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_automation_runs_subject' AND conrelid = 'user_automation_runs'::regclass) THEN
    ALTER TABLE user_automation_runs ADD CONSTRAINT user_automation_runs_subject CHECK (automation_id IS NOT NULL OR workflow_id IS NOT NULL);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_user_automation_runs_claim ON user_automation_runs(next_attempt_at) WHERE workflow_id IS NOT NULL AND status IN ('PENDING','RUNNING');
CREATE INDEX IF NOT EXISTS idx_user_automation_runs_workflow ON user_automation_runs(workflow_id, created_at DESC);
-- One logical execution per workflow per event, whatever happens to the event delivery.
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_automation_runs_one_per_event ON user_automation_runs(workflow_id, event_id) WHERE workflow_id IS NOT NULL AND event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_automation_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type VARCHAR(60) NOT NULL,
  source VARCHAR(40) NOT NULL,
  idempotency_key VARCHAR(200) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','MATCHED','NO_MATCH','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  processed_at TIMESTAMPTZ,
  last_error VARCHAR(300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_automation_events_dedupe UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_user_automation_events_pending ON user_automation_events(created_at) WHERE status = 'RECEIVED';

CREATE OR REPLACE FUNCTION user_automation_event_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'events cannot be deleted' USING ERRCODE = '42501'; END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.event_type <> OLD.event_type OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.payload <> OLD.payload OR NEW.source <> OLD.source THEN
    RAISE EXCEPTION 'an event cannot be rewritten' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_user_automation_event_guard ON user_automation_events;
CREATE TRIGGER trg_user_automation_event_guard BEFORE UPDATE OR DELETE ON user_automation_events FOR EACH ROW EXECUTE FUNCTION user_automation_event_guard();

CREATE TABLE IF NOT EXISTS user_automation_run_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES user_automation_runs(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL,
  action_type VARCHAR(60) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','FAILED')),
  idempotency_key VARCHAR(240) NOT NULL,
  result JSONB,
  error_code VARCHAR(60),
  error_message VARCHAR(300),
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CONSTRAINT user_automation_run_steps_position UNIQUE (run_id, position)
);

-- Every state change of an execution, in order. Append-only.
CREATE TABLE IF NOT EXISTS user_automation_run_events (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  actor VARCHAR(80) NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_automation_run_events_run ON user_automation_run_events(run_id, created_at);
DROP TRIGGER IF EXISTS trg_user_automation_run_events_immutable ON user_automation_run_events;
CREATE TRIGGER trg_user_automation_run_events_immutable BEFORE UPDATE OR DELETE ON user_automation_run_events FOR EACH ROW EXECUTE FUNCTION user_automation_records_immutable();

CREATE TABLE IF NOT EXISTS user_automation_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title VARCHAR(160) NOT NULL,
  body VARCHAR(500) NOT NULL DEFAULT '',
  channel VARCHAR(20) NOT NULL DEFAULT 'IN_APP',
  run_id TEXT,
  idempotency_key VARCHAR(240) NOT NULL UNIQUE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_automation_notifications_user ON user_automation_notifications(user_id, created_at DESC);

-- A request to approve one execution of a workflow (used when the person chose "ask me first").
DO $$
DECLARE name TEXT;
BEGIN
  FOR name IN SELECT conname FROM pg_constraint WHERE conrelid = 'user_authorizations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%ENABLE_WORKFLOW%' AND conname <> 'user_authorizations_action_allowed' LOOP
    EXECUTE format('ALTER TABLE user_authorizations DROP CONSTRAINT %I', name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_authorizations_action_allowed' AND conrelid = 'user_authorizations'::regclass) THEN
    ALTER TABLE user_authorizations ADD CONSTRAINT user_authorizations_action_allowed CHECK (action IN ('ENABLE_WORKFLOW','CONTACT_RECOVERY_CONFIRMATION','APPROVE_EXECUTION'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Device lock through R7: single-use authorization grants and the link between an execution step and its R7 command.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE name TEXT;
BEGIN
  FOR name IN SELECT conname FROM pg_constraint WHERE conrelid = 'user_automation_runs'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%AWAITING_APPROVAL%' AND conname <> 'user_automation_runs_state_v2' LOOP
    EXECUTE format('ALTER TABLE user_automation_runs DROP CONSTRAINT %I', name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_automation_runs_state_v2' AND conrelid = 'user_automation_runs'::regclass) THEN
    ALTER TABLE user_automation_runs ADD CONSTRAINT user_automation_runs_state_v2 CHECK (status IN ('PENDING','RUNNING','EXECUTED','FAILED','CANCELLED','AWAITING_APPROVAL','REJECTED','EXPIRED','AWAITING_DEVICE','UNVERIFIED'));
  END IF;
  FOR name IN SELECT conname FROM pg_constraint WHERE conrelid = 'user_automation_run_steps'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%COMPLETED%' AND conname <> 'user_automation_run_steps_state_v2' LOOP
    EXECUTE format('ALTER TABLE user_automation_run_steps DROP CONSTRAINT %I', name);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_automation_run_steps_state_v2' AND conrelid = 'user_automation_run_steps'::regclass) THEN
    ALTER TABLE user_automation_run_steps ADD CONSTRAINT user_automation_run_steps_state_v2 CHECK (status IN ('PENDING','COMPLETED','FAILED','WAITING','ACKNOWLEDGED'));
  END IF;
END $$;

-- A grant is created only when the owner approves one execution with fresh MFA. It is bound to the owner, the device, the run and the
-- action, expires with the MFA freshness window, and can be consumed once. The worker presents the MFA time recorded here to R7; it can
-- never make up a newer one.
CREATE TABLE IF NOT EXISTS user_automation_grants (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES user_automation_runs(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL,
  action VARCHAR(40) NOT NULL CHECK (action IN ('LOCK_DEVICE')),
  verification_method VARCHAR(20) NOT NULL CHECK (verification_method = 'mfa'),
  verified_at TIMESTAMPTZ NOT NULL,
  current_device_id TEXT,
  approval_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_automation_grants_one_per_run UNIQUE (run_id, action)
);
CREATE OR REPLACE FUNCTION user_automation_grant_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'authorization grants cannot be deleted' USING ERRCODE = '42501'; END IF;
  IF OLD.consumed_at IS NOT NULL THEN RAISE EXCEPTION 'a consumed grant cannot change' USING ERRCODE = '42501'; END IF;
  IF NEW.id <> OLD.id OR NEW.owner_id <> OLD.owner_id OR NEW.run_id <> OLD.run_id OR NEW.device_id <> OLD.device_id OR NEW.action <> OLD.action
     OR NEW.verified_at <> OLD.verified_at OR NEW.expires_at <> OLD.expires_at OR NEW.approval_id <> OLD.approval_id THEN
    RAISE EXCEPTION 'a grant can only be consumed, never rewritten' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_user_automation_grant_guard ON user_automation_grants;
CREATE TRIGGER trg_user_automation_grant_guard BEFORE UPDATE OR DELETE ON user_automation_grants FOR EACH ROW EXECUTE FUNCTION user_automation_grant_guard();

-- The execution step and the R7 command it requested. One row per step, so a step can never request two commands.
CREATE TABLE IF NOT EXISTS user_automation_device_commands (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES user_automation_runs(id) ON DELETE RESTRICT,
  step_position INTEGER NOT NULL,
  owner_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action VARCHAR(40) NOT NULL,
  grant_id TEXT REFERENCES user_automation_grants(id) ON DELETE RESTRICT,
  request_key VARCHAR(128) NOT NULL,
  command_id TEXT,
  state VARCHAR(20) NOT NULL DEFAULT 'RESERVED' CHECK (state IN ('RESERVED','QUEUED','DELIVERED','ACKNOWLEDGED','VERIFIED','FAILED','EXPIRED')),
  result_code VARCHAR(64),
  queued_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_automation_device_commands_step UNIQUE (run_id, step_position)
);
CREATE INDEX IF NOT EXISTS idx_user_automation_device_commands_command ON user_automation_device_commands(command_id);

COMMIT;

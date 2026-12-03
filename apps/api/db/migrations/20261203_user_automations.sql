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

COMMIT;

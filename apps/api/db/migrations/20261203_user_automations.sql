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

COMMIT;

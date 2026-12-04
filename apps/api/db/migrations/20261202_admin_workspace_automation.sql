BEGIN;

CREATE TABLE IF NOT EXISTS admin_workflows (
  id TEXT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500),
  trigger_type VARCHAR(80) NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflows_enabled_trigger
  ON admin_workflows(enabled, trigger_type);

CREATE TABLE IF NOT EXISTS admin_workflow_runs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES admin_workflows(id) ON DELETE RESTRICT,
  status VARCHAR(40) NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (status IN ('PENDING_APPROVAL','APPROVED','QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED')),
  trigger_event_id TEXT,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  execution_result JSONB,
  error_code VARCHAR(80),
  error_message VARCHAR(500),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_status
  ON admin_workflow_runs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_workflow
  ON admin_workflow_runs(workflow_id, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_workspace_events (
  id TEXT PRIMARY KEY,
  event_type VARCHAR(100) NOT NULL,
  source_module VARCHAR(80) NOT NULL,
  actor_id TEXT,
  target_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workspace_events_type_date
  ON admin_workspace_events(event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_workspace_outbox (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES admin_workspace_events(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','PROCESSING','PUBLISHED','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  UNIQUE(event_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_outbox_pending
  ON admin_workspace_outbox(available_at)
  WHERE status IN ('PENDING','FAILED');

-- Durable leases and idempotent workflow execution. ALTERs support databases
-- that received the initial admin-workspace schema before this migration.
ALTER TABLE admin_workspace_outbox
  ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE admin_workflow_runs
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_owner TEXT,
  ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_workflow_run_idempotency
  ON admin_workflow_runs(idempotency_key);
UPDATE admin_workspace_outbox SET lease_until=COALESCE(lease_until,locked_at,created_at) WHERE status='PROCESSING' AND lease_until IS NULL;

CREATE TABLE IF NOT EXISTS admin_workflow_queue (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES admin_workflow_runs(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED')),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by TEXT,
  lease_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_queue_ready
  ON admin_workflow_queue(status, available_at);

COMMIT;

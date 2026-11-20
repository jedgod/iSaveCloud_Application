-- v8.3 phase 2: first Super Admin bootstrap (two-person approval, single use). Additive and idempotent.
-- See src/lib/admin-bootstrap.js and scripts/bootstrap-super-admin.js.

CREATE TABLE IF NOT EXISTS admin_bootstrap_requests (
  id TEXT PRIMARY KEY,
  target_user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','EXECUTED','CANCELLED','EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  executed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS admin_bootstrap_approvals (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES admin_bootstrap_requests(id),
  approver_user_id TEXT NOT NULL,
  approver_role TEXT NOT NULL,
  mfa_verified_at TIMESTAMPTZ NOT NULL,   -- the approver session's MFA time, read from the database at approval
  session_id TEXT NOT NULL,
  approval_ref TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, approver_user_id)    -- one approval per administrator per request
);

-- At most one row, ever: its existence IS the "bootstrap is complete and disabled" switch.
CREATE TABLE IF NOT EXISTS admin_bootstrap_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  completed_at TIMESTAMPTZ NOT NULL,
  request_id TEXT NOT NULL,
  target_user_id TEXT NOT NULL
);

-- Approvals and the completion record are immutable.
CREATE OR REPLACE FUNCTION admin_bootstrap_immutable() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'admin bootstrap records are append-only';
END;
$fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS admin_bootstrap_approvals_immutable ON admin_bootstrap_approvals;
CREATE TRIGGER admin_bootstrap_approvals_immutable BEFORE UPDATE OR DELETE ON admin_bootstrap_approvals
  FOR EACH ROW EXECUTE FUNCTION admin_bootstrap_immutable();

DROP TRIGGER IF EXISTS admin_bootstrap_state_immutable ON admin_bootstrap_state;
CREATE TRIGGER admin_bootstrap_state_immutable BEFORE UPDATE OR DELETE ON admin_bootstrap_state
  FOR EACH ROW EXECUTE FUNCTION admin_bootstrap_immutable();

-- Requests may change status (PENDING -> EXECUTED/EXPIRED/CANCELLED) but are never deleted.
CREATE OR REPLACE FUNCTION admin_bootstrap_requests_guard() RETURNS trigger AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'admin bootstrap requests cannot be deleted'; END IF;
  IF OLD.target_user_id <> NEW.target_user_id OR OLD.reason <> NEW.reason OR OLD.requested_by <> NEW.requested_by OR OLD.created_at <> NEW.created_at THEN
    RAISE EXCEPTION 'admin bootstrap request fields are immutable';
  END IF;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS admin_bootstrap_requests_guard ON admin_bootstrap_requests;
CREATE TRIGGER admin_bootstrap_requests_guard BEFORE UPDATE OR DELETE ON admin_bootstrap_requests
  FOR EACH ROW EXECUTE FUNCTION admin_bootstrap_requests_guard();

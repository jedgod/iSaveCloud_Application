-- Rollback of 20261123_admin_bootstrap.sql. Destroys the bootstrap audit trail; refuses once a bootstrap has completed.
-- The guard uses dynamic SQL: a plain reference to a table that no longer exists fails at parse time, which would make
-- this script impossible to re-run on an already rolled-back database.
DO $guard$
DECLARE completed BOOLEAN := FALSE;
BEGIN
  IF to_regclass('admin_bootstrap_state') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM admin_bootstrap_state)' INTO completed;
  END IF;
  IF completed AND COALESCE(current_setting('isavecloud.allow_destroy_bootstrap_audit', true), '') <> 'on' THEN
    RAISE EXCEPTION 'refusing: a Super Admin bootstrap has completed and its audit trail would be destroyed. Export it first, then SET LOCAL isavecloud.allow_destroy_bootstrap_audit = ''on'' in the same transaction.';
  END IF;
END
$guard$;
DROP TABLE IF EXISTS admin_bootstrap_approvals;
DROP TABLE IF EXISTS admin_bootstrap_requests;
DROP TABLE IF EXISTS admin_bootstrap_state;
DROP FUNCTION IF EXISTS admin_bootstrap_immutable();
DROP FUNCTION IF EXISTS admin_bootstrap_requests_guard();

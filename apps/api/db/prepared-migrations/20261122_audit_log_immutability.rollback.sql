-- Rollback for 20261122_audit_log_immutability.sql (PREPARED, NOT APPLIED).
BEGIN;
DROP TRIGGER IF EXISTS device_audit_logs_no_update_delete ON device_audit_logs;
DROP TRIGGER IF EXISTS device_audit_logs_no_truncate ON device_audit_logs;
DROP FUNCTION IF EXISTS isavecloud_audit_block_row_mutation();
DROP FUNCTION IF EXISTS isavecloud_audit_block_truncate();
COMMIT;

-- PREPARED, NOT APPLIED. Database-enforced immutability for the security audit trail (device_audit_logs).
-- Additive and idempotent: creates two functions and three triggers; no table, column or data is changed.
-- Review, rehearse on a copy of production, then apply in a maintenance window with its own approval. Rollback:
-- 20261122_audit_log_immutability.rollback.sql.
--
-- Rules enforced for every role that does not disable the trigger (a superuser/table owner still can, deliberately visible
-- in pg logs and by the DDL itself):
--   * DELETE is refused.
--   * TRUNCATE is refused (including TRUNCATE ... CASCADE from devices).
--   * UPDATE is refused, with ONE exception: the foreign keys "deviceId" -> devices ON DELETE SET NULL (and "commandId") may
--     null those two columns when the parent row is removed. Every other column must be byte-identical, so deleting a device
--     still works and the audit row keeps its evidence.
-- Nothing in the application deletes or updates these rows (searched src/), so no code change is required.
BEGIN;

CREATE OR REPLACE FUNCTION isavecloud_audit_block_row_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit_log_immutable: rows in % cannot be deleted', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- UPDATE: allow only the ON DELETE SET NULL referential action on "deviceId" / "commandId".
  IF (to_jsonb(NEW) - 'deviceId' - 'commandId') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'deviceId' - 'commandId')
     AND (NEW."deviceId" IS NULL OR NEW."deviceId" IS NOT DISTINCT FROM OLD."deviceId")
     AND (NEW."commandId" IS NULL OR NEW."commandId" IS NOT DISTINCT FROM OLD."commandId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_log_immutable: rows in % cannot be modified', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION isavecloud_audit_block_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_immutable: % cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS device_audit_logs_no_update_delete ON device_audit_logs;
CREATE TRIGGER device_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON device_audit_logs
  FOR EACH ROW EXECUTE FUNCTION isavecloud_audit_block_row_mutation();

DROP TRIGGER IF EXISTS device_audit_logs_no_truncate ON device_audit_logs;
CREATE TRIGGER device_audit_logs_no_truncate
  BEFORE TRUNCATE ON device_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION isavecloud_audit_block_truncate();

-- Defence in depth (OPTIONAL, role name is environment specific; uncomment and adapt after review):
-- REVOKE UPDATE, DELETE, TRUNCATE ON device_audit_logs FROM <application_role>;

COMMIT;

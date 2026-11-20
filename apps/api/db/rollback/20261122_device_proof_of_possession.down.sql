-- Rollback of 20261122_device_proof_of_possession.sql. Removes device keys: sensitive recovery actions fall back to step-up only.
-- Dynamic SQL in the guard keeps the script re-runnable after the table is gone.
DO $guard$
DECLARE has_active BOOLEAN := FALSE;
BEGIN
  IF to_regclass('device_keys') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM device_keys WHERE status = ''ACTIVE'')' INTO has_active;
  END IF;
  IF has_active AND COALESCE(current_setting('isavecloud.allow_key_downgrade', true), '') <> 'on' THEN
    RAISE EXCEPTION 'refusing: active device keys exist; dropping them weakens recovery authorization to step-up only. SET LOCAL isavecloud.allow_key_downgrade = ''on'' in the same transaction to proceed.';
  END IF;
END
$guard$;
DROP TABLE IF EXISTS device_challenges;
DROP TABLE IF EXISTS device_keys;
ALTER TABLE auth_sessions DROP COLUMN IF EXISTS binding_strength;
ALTER TABLE auth_sessions DROP COLUMN IF EXISTS client_kind;

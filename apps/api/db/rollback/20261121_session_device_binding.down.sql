-- Rollback of 20261121_session_device_binding.sql.
DROP INDEX IF EXISTS auth_sessions_device_idx;
ALTER TABLE auth_sessions DROP COLUMN IF EXISTS device_id;

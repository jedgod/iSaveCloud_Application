-- v8.3 session-bound device identity. The server (not the client) records which enrolled device a session belongs to.
-- Additive and idempotent. Existing sessions keep device_id NULL (= web / unbound) until they enroll or bind.
ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS device_id TEXT;
CREATE INDEX IF NOT EXISTS auth_sessions_device_idx ON auth_sessions (device_id) WHERE device_id IS NOT NULL;

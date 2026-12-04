-- R7: Android Device Owner lock delivery (ANDROID_DEVICE_OWNER_LOCK), durable wake-up outbox and the agent's signed management state.
-- Requires 20261124_r7_zero_trust.sql, 20261207_r7_command_results.sql and 20261208_r6_agent_applications.sql.
-- Rehearse on a disposable PostgreSQL database first; do not run on a shared or production database without a verified backup and approval.
--
-- What this changes:
--   1. r7.commands.action accepts ANDROID_DEVICE_OWNER_LOCK. LOCK_DEVICE, ENABLE_LOST_MODE and STOP_LOST_MODE stay owned by Tenant MDM:
--      R7 still refuses to queue, deliver, acknowledge or verify them. The new action is a separate, Android-agent-only path.
--   2. r7.command_wake_outbox: one row per queued command, written in the same transaction as the command, so a command is never committed
--      without its wake-up. A worker sends the data-only push and retries with bounded backoff.
--   3. r7.agent_management_state: the latest management state the agent reported in a request signed with its hardware-attested key
--      (Device Owner or not, admin active, secure credential). The server requires a fresh DEVICE_OWNER report from the device's current key
--      before it queues an ANDROID_DEVICE_OWNER_LOCK. This is the agent's own report ("agent-reported Device Owner"), not a provider attestation.
--   4. r7.commands.nonce and r7.commands.delivered_key_id, both set only for ANDROID_DEVICE_OWNER_LOCK: a per-command random challenge the
--      execution evidence must echo, and the R6 key the command was handed to. Acknowledgment and result must come from that same key.
--
-- Rollback (only before any ANDROID_DEVICE_OWNER_LOCK command exists):
--   DROP TABLE r7.command_wake_outbox; DROP TABLE r7.agent_management_state;
--   ALTER TABLE r7.commands DROP COLUMN nonce, DROP COLUMN delivered_key_id;
--   then restore the original action check: CHECK (action IN ('REQUEST_LOCATION','ENABLE_LOST_MODE','STOP_LOST_MODE','LOCK_DEVICE')).

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace ns ON ns.oid = rel.relnamespace
           WHERE ns.nspname = 'r7' AND rel.relname = 'commands' AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE r7.commands DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE r7.commands ADD CONSTRAINT r7_commands_action_check
  CHECK (action IN ('REQUEST_LOCATION','ENABLE_LOST_MODE','STOP_LOST_MODE','LOCK_DEVICE','ANDROID_DEVICE_OWNER_LOCK'));

CREATE TABLE IF NOT EXISTS r7.command_wake_outbox (
  id uuid PRIMARY KEY,
  command_id uuid NOT NULL UNIQUE REFERENCES r7.commands(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  owner_id text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','sent','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error_code text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_r7_command_wake_due ON r7.command_wake_outbox(state, available_at);

CREATE TABLE IF NOT EXISTS r7.agent_management_state (
  device_id text PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  management_mode text NOT NULL CHECK (management_mode IN ('DEVICE_OWNER','PROFILE_OWNER','DEVICE_ADMIN','NONE')),
  admin_active boolean NOT NULL,
  device_secure boolean NOT NULL,
  api_level integer NOT NULL CHECK (api_level BETWEEN 1 AND 1000),
  verified_key_id text NOT NULL,
  observed_at timestamptz NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE r7.commands ADD COLUMN IF NOT EXISTS nonce text CHECK (nonce IS NULL OR nonce ~ '^[a-f0-9]{64}$');
ALTER TABLE r7.commands ADD COLUMN IF NOT EXISTS delivered_key_id text;

-- ARPE phase 4: durable owner notification jobs (with retries and delivery status) and the backup-hold worker's verification columns.
-- Additive. Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.

-- A notification is a durable job, written in the same transaction as the event that caused it, and delivered by a worker with retries.
-- SENT means the provider ACCEPTED it (for e-mail: the provider returned an id). Delivery to the inbox is not tracked yet (no provider webhook).
CREATE TABLE IF NOT EXISTS arpe_notification_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  kind text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('IN_APP', 'EMAIL')),
  dedupe_key text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 6,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  delivered_at timestamptz,
  delivery_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, device_id, channel, dedupe_key)
);
CREATE INDEX IF NOT EXISTS arpe_notification_jobs_due_idx ON arpe_notification_jobs (next_attempt_at) WHERE status IN ('PENDING', 'FAILED');

-- The hold itself is the backups' own legal-hold mechanism (metadata.securityHold, honoured by every delete path). These columns record what the worker verified.
ALTER TABLE arpe_backup_holds ADD COLUMN IF NOT EXISTS verified_backup_id text;
ALTER TABLE arpe_backup_holds ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE arpe_backup_holds ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
ALTER TABLE arpe_backup_holds ADD COLUMN IF NOT EXISTS released_by text;
ALTER TABLE arpe_backup_holds ADD COLUMN IF NOT EXISTS release_note text;

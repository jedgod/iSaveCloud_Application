-- R8.5 Secure ownership transfer. Additive and idempotent.
--
-- A transfer is a mutually accepted hand-over of ONE device from its current owner to a recipient. It moves through
--   PENDING   invitation created by the owner (fresh MFA); single-use, recipient-bound, expires (24 h)
--   ACCEPTED  the recipient accepted (fresh MFA); ownership has NOT changed yet. The recipient must now enroll the device's own key (R6 re-enrollment),
--             which is the proof of possession; the invitation alone is never ownership proof
--   COMPLETED the device was re-enrolled by the recipient and ownership moved, atomically, in the same transaction as the key enrollment
--   DECLINED / CANCELLED / EXPIRED / FAILED   terminal. BLOCKED: a recovery case, dispute or legal hold stopped it (it may resume when the block clears or expire)
-- A completed transfer is never reversed automatically. Undoing it takes a new, separately authorised transfer or the formal ownership-dispute process.
-- Only a hash of the invitation secret is stored. No coordinates, backups, files, photos or reports are copied between owners.

CREATE TABLE IF NOT EXISTS device_transfers (
  id                    TEXT PRIMARY KEY,
  device_id             TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  from_user_id          TEXT NOT NULL,
  to_user_id            TEXT,
  recipient_email_hash  TEXT NOT NULL,
  token_hash            TEXT NOT NULL UNIQUE,
  state                 TEXT NOT NULL CHECK (state IN ('PENDING','ACCEPTED','COMPLETED','FAILED','DECLINED','CANCELLED','EXPIRED','BLOCKED')),
  state_reason          TEXT,
  invitation_expires_at TIMESTAMPTZ NOT NULL,
  accepted_at           TIMESTAMPTZ,
  enrollment_expires_at TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  new_key_id            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- at most one open transfer per device (a concurrent second invitation cannot exist)
CREATE UNIQUE INDEX IF NOT EXISTS device_transfers_one_open ON device_transfers (device_id) WHERE state IN ('PENDING','ACCEPTED','BLOCKED');
CREATE INDEX IF NOT EXISTS device_transfers_from ON device_transfers (from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS device_transfers_to ON device_transfers (to_user_id) WHERE to_user_id IS NOT NULL;

-- Durable notifications (outbox): written in the same transaction as the state change, delivered afterwards and retryable. A delivery failure can never
-- duplicate or undo a transfer. The body never contains a secret.
CREATE TABLE IF NOT EXISTS device_transfer_notifications (
  id            TEXT PRIMARY KEY,
  transfer_id   TEXT NOT NULL REFERENCES device_transfers(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL,
  kind          TEXT NOT NULL,
  device_label  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at  TIMESTAMPTZ,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT
);
CREATE INDEX IF NOT EXISTS device_transfer_notifications_pending ON device_transfer_notifications (created_at) WHERE delivered_at IS NULL;
CREATE INDEX IF NOT EXISTS device_transfer_notifications_user ON device_transfer_notifications (user_id, created_at DESC);

-- Terminal rows are history: they can never be edited, so a finished transfer cannot be quietly reopened or reversed.
CREATE OR REPLACE FUNCTION device_transfers_terminal() RETURNS trigger AS $$
BEGIN
  IF OLD.state IN ('COMPLETED','FAILED','DECLINED','CANCELLED','EXPIRED') THEN
    RAISE EXCEPTION 'a finished device transfer is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS device_transfers_terminal ON device_transfers;
CREATE TRIGGER device_transfers_terminal BEFORE UPDATE ON device_transfers FOR EACH ROW EXECUTE FUNCTION device_transfers_terminal();

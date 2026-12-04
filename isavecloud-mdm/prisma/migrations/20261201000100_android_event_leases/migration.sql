-- Add durable lease and retry state to the existing Android provider-event
-- deduplication table. The event payload is intentionally not persisted.
ALTER TABLE mdm.provider_event
  ADD COLUMN event_type text NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN status text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN max_attempts integer NOT NULL DEFAULT 8,
  ADD COLUMN lease_owner text,
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_expires_at timestamptz(3),
  ADD COLUMN next_attempt_at timestamptz(3) NOT NULL DEFAULT now(),
  ADD COLUMN last_error_code text,
  ADD COLUMN processing_started_at timestamptz(3),
  ADD COLUMN updated_at timestamptz(3) NOT NULL DEFAULT now();

UPDATE mdm.provider_event
   SET status = CASE WHEN processed_at IS NULL THEN 'PENDING' ELSE 'PROCESSED' END,
       updated_at = COALESCE(processed_at, received_at);

ALTER TABLE mdm.provider_event
  ADD CONSTRAINT provider_event_status_check
    CHECK (status IN ('PENDING', 'PROCESSING', 'PROCESSED', 'RETRY', 'DEAD_LETTER')),
  ADD CONSTRAINT provider_event_attempts_check
    CHECK (attempt_count >= 0 AND max_attempts > 0);

CREATE INDEX provider_event_ready_idx
  ON mdm.provider_event (next_attempt_at, received_at)
  WHERE status IN ('PENDING', 'RETRY');

CREATE INDEX provider_event_lease_expiry_idx
  ON mdm.provider_event (lease_expires_at)
  WHERE status = 'PROCESSING';

CREATE INDEX provider_event_dead_letter_idx
  ON mdm.provider_event (updated_at DESC)
  WHERE status = 'DEAD_LETTER';

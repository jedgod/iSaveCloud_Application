BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS registration_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS mobile_number TEXT,
  ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE ownership_documents
  ADD COLUMN IF NOT EXISTS extraction_status TEXT NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'UPLOADED',
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP(3);

ALTER TABLE ownership_documents
  DROP CONSTRAINT IF EXISTS ownership_extraction_status_check;

ALTER TABLE ownership_documents
  ADD CONSTRAINT ownership_extraction_status_check
  CHECK (extraction_status IN ('NOT_STARTED', 'PROCESSING', 'EXTRACTED', 'FAILED'));

ALTER TABLE ownership_documents
  DROP CONSTRAINT IF EXISTS ownership_verification_status_check;

ALTER TABLE ownership_documents
  ADD CONSTRAINT ownership_verification_status_check
  CHECK (verification_status IN (
    'UPLOADED', 'PROCESSING', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'NEEDS_MORE_INFORMATION'
  ));

CREATE TABLE IF NOT EXISTS mobile_audit_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMP(3) NOT NULL,
  received_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
  source_event_id TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mobile_audit_source_event
  ON mobile_audit_events(user_id, source_event_id)
  WHERE source_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS backup_chunks (
  id TEXT PRIMARY KEY,
  backup_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  chunk_index INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  uploaded_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
  UNIQUE(backup_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_devices_user_registration_status
  ON devices("userId", ((registration_metadata->>'registrationStatus')));

CREATE INDEX IF NOT EXISTS idx_ownership_documents_device
  ON ownership_documents("deviceId", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS idx_ownership_documents_status
  ON ownership_documents(verification_status, "createdAt" DESC);

CREATE INDEX IF NOT EXISTS idx_ownership_events_device
  ON ownership_verification_events("deviceId", created_at DESC);

CREATE OR REPLACE FUNCTION enforce_document_verification()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.verification_status = 'VERIFIED' AND NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION 'VERIFIED ownership documents require reviewed_at';
  END IF;
  IF NEW.verification_status = 'VERIFIED' AND NEW.reviewed_by IS NULL THEN
    RAISE EXCEPTION 'VERIFIED ownership documents require reviewed_by';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_document_verification ON ownership_documents;
CREATE TRIGGER trg_enforce_document_verification
  BEFORE INSERT OR UPDATE ON ownership_documents
  FOR EACH ROW EXECUTE FUNCTION enforce_document_verification();

CREATE OR REPLACE FUNCTION audit_ownership_status_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.verification_status IS DISTINCT FROM NEW.verification_status THEN
    INSERT INTO ownership_verification_events (
      id, "userId", "deviceId", "documentId", event_type, metadata_json, created_at
    ) VALUES (
      gen_random_uuid()::text, NEW."userId", NEW."deviceId", NEW.id,
      'OWNERSHIP_DOCUMENT_STATUS_CHANGED',
      jsonb_build_object('from', OLD.verification_status, 'to', NEW.verification_status),
      NOW()
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_ownership_status_change ON ownership_documents;
CREATE TRIGGER trg_audit_ownership_status_change
  AFTER UPDATE ON ownership_documents
  FOR EACH ROW EXECUTE FUNCTION audit_ownership_status_change();

COMMIT;
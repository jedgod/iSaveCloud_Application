-- Smart Receipt Vault and AI receipt triage (iSaveCloud AI Intelligence & Smart Receipt Implementation guide, 5 Dec 2026).
-- Requires the devices table. Rehearse on a disposable PostgreSQL database first; do not run on a shared or production database
-- without a verified backup and approval. Idempotent: every statement can be re-run.
--
-- What this adds (nothing existing is altered):
--   receipts                     one row per paper or electronic receipt. device_id is OPTIONAL: a receipt can be stored before, or
--                                without, a device. A receipt never establishes ownership and never changes a device's state.
--   receipt_jobs                 durable scan-and-extract queue (FOR UPDATE SKIP LOCKED, leases, retries, stale-lock recovery).
--   receipt_audit_events         per-user hash-chained audit trail: upload, scan, extraction, analysis, review, link, deletion.
--   receipt_ai_analyses          every triage run: provider, model, schema version, input/output hashes, findings.
--   receipt_identifier_matches   keyed hashes of IMEI/serial numbers read from a receipt, to SUGGEST a link to an owned device.
--
-- Rollback: db/rollback/20261212_receipt_vault.rollback.sql (drops the tables; stored files must be removed separately).

CREATE TABLE IF NOT EXISTS receipts (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  device_id text NULL REFERENCES devices(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('CAMERA', 'GALLERY', 'FILE_UPLOAD', 'EMAIL', 'MERCHANT_API')),
  document_type text NOT NULL DEFAULT 'PURCHASE_RECEIPT'
    CHECK (document_type IN ('PURCHASE_RECEIPT', 'INVOICE', 'WARRANTY', 'PROOF_OF_PURCHASE', 'SHIPPING_RECORD', 'OTHER')),
  original_file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  storage_key text NOT NULL,
  status text NOT NULL DEFAULT 'QUARANTINED' CHECK (status IN (
    'QUARANTINED', 'SCANNING', 'PROCESSING', 'NEEDS_REVIEW', 'REVIEWED', 'LINKED', 'REJECTED_MALWARE', 'FAILED', 'DELETED')),
  scan_status text NOT NULL DEFAULT 'PENDING' CHECK (scan_status IN ('PENDING', 'CLEAN', 'INFECTED', 'NOT_SCANNED')),
  extraction_status text CHECK (extraction_status IN ('EXTRACTED', 'NO_TEXT', 'OCR_UNAVAILABLE', 'FAILED')),
  extracted_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  field_provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  extraction_confidence numeric(5,4) CHECK (extraction_confidence IS NULL OR extraction_confidence BETWEEN 0 AND 1),
  fingerprint text,
  duplicate_of text REFERENCES receipts(id) ON DELETE SET NULL,
  duplicate_match_type text CHECK (duplicate_match_type IS NULL OR duplicate_match_type IN ('NORMALIZED_FIELDS')),
  duplicate_reviewed boolean NOT NULL DEFAULT false,
  user_confirmed_at timestamptz,
  linked_at timestamptz,
  link_provenance text CHECK (link_provenance IS NULL OR link_provenance IN ('USER_CONFIRMED', 'MERCHANT_API_VERIFIED', 'MANUALLY_REVIEWED')),
  warranty_until date,
  return_until date,
  retention_until timestamptz,
  legal_hold boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
-- The same exact file once per account while it is in the vault; another account's identical file is never disclosed.
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_user_sha256_live ON receipts (user_id, sha256) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_user_created ON receipts (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_device_created ON receipts (device_id, created_at DESC) WHERE device_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_user_fingerprint ON receipts (user_id, fingerprint) WHERE fingerprint IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_retention ON receipts (retention_until) WHERE retention_until IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS receipt_jobs (
  id bigserial PRIMARY KEY,
  receipt_id text NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  job_type text NOT NULL CHECK (job_type IN ('SCAN_AND_EXTRACT')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'RETRY', 'FAILED')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  lease_token text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, job_type)
);
CREATE INDEX IF NOT EXISTS idx_receipt_jobs_ready ON receipt_jobs (status, available_at, id);

CREATE TABLE IF NOT EXISTS receipt_audit_events (
  id bigserial PRIMARY KEY,
  receipt_id text NOT NULL,
  user_id text NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  previous_hash text NOT NULL,
  event_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipt_audit_timeline ON receipt_audit_events (receipt_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipt_audit_user_chain ON receipt_audit_events (user_id, id DESC);
CREATE OR REPLACE FUNCTION receipt_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'receipt_audit_events is append-only';
END $$;
DROP TRIGGER IF EXISTS trg_receipt_audit_append_only ON receipt_audit_events;
CREATE TRIGGER trg_receipt_audit_append_only BEFORE UPDATE OR DELETE ON receipt_audit_events
  FOR EACH ROW EXECUTE FUNCTION receipt_audit_append_only();

CREATE TABLE IF NOT EXISTS receipt_ai_analyses (
  id text PRIMARY KEY,
  receipt_id text NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('COMPLETED', 'NEEDS_REVIEW', 'FAILED')),
  provider text NOT NULL,
  model text NOT NULL,
  schema_version text NOT NULL,
  input_hash text NOT NULL,
  output_hash text,
  classification text,
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  limitations jsonb NOT NULL DEFAULT '[]'::jsonb,
  requires_human_review boolean NOT NULL DEFAULT true,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipt_ai_analyses_receipt ON receipt_ai_analyses (receipt_id, created_at DESC);

CREATE TABLE IF NOT EXISTS receipt_identifier_matches (
  id bigserial PRIMARY KEY,
  receipt_id text NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  identifier_type text NOT NULL CHECK (identifier_type IN ('IMEI', 'SERIAL_NUMBER')),
  identifier_hash text NOT NULL,
  masked_value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, identifier_type, identifier_hash)
);

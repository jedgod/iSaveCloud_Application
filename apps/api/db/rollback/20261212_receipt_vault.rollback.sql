-- Rollback for db/migrations/20261212_receipt_vault.sql. Destroys receipt records and their audit trail.
-- Stored receipt files (RECEIPT_STORAGE_ROOT or the S3 bucket) are NOT removed by this script: export or delete them deliberately.
DROP TABLE IF EXISTS receipt_identifier_matches;
DROP TABLE IF EXISTS receipt_ai_analyses;
DROP TABLE IF EXISTS receipt_jobs;
DROP TABLE IF EXISTS receipt_audit_events;
DROP FUNCTION IF EXISTS receipt_audit_append_only();
DROP TABLE IF EXISTS receipts;

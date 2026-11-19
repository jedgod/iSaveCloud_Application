-- v8.3 schema reconciliation. Every statement is idempotent and additive: safe to run on a clean install and on an
-- existing database (no data is rewritten, no constraint is added that existing rows could violate).

-- 1. backup_transfers: read and written by routes/recovery.js, created by no earlier migration
--    (the Prisma migrations create "BackupTransfer", a different name that the code never uses).
CREATE TABLE IF NOT EXISTS backup_transfers (
  id TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "sourceDeviceId" TEXT NOT NULL,
  "targetDeviceId" TEXT NOT NULL,
  "backupId" TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS backup_transfers_user_idx ON backup_transfers ("userId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS backup_transfers_backup_idx ON backup_transfers ("backupId");

-- 2. Prisma @updatedAt columns are NOT NULL with no database default (Prisma fills them client-side), but the API's
--    hand-written INSERTs never set them. Give every such column a default so those inserts work.
DO $$
DECLARE col RECORD;
BEGIN
  FOR col IN
    SELECT table_name, column_name
      FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'updatedAt' AND is_nullable = 'NO' AND column_default IS NULL
  LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT CURRENT_TIMESTAMP', col.table_name, col.column_name);
  END LOOP;
END $$;

-- 3. Columns that application code reads (entitlement lookups tolerate their absence, billing/me endpoints expect them).
ALTER TABLE users ADD COLUMN IF NOT EXISTS max_recovery_cases INTEGER;

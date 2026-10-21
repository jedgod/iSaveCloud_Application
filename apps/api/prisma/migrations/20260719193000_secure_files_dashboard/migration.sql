ALTER TABLE "SecureFile"
ADD COLUMN IF NOT EXISTS "userId" TEXT NOT NULL DEFAULT 'local-user';

ALTER TABLE "FileActivityLog"
ADD COLUMN IF NOT EXISTS "userId" TEXT NOT NULL DEFAULT 'local-user';

CREATE INDEX IF NOT EXISTS "SecureFile_userId_status_updatedAt_idx"
ON "SecureFile"("userId", "status", "updatedAt");

CREATE INDEX IF NOT EXISTS "FileActivityLog_userId_createdAt_idx"
ON "FileActivityLog"("userId", "createdAt");

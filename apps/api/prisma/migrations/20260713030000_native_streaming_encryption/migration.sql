ALTER TABLE "backup_files"
  ADD COLUMN IF NOT EXISTS "plaintext_size_bytes" BIGINT,
  ADD COLUMN IF NOT EXISTS "encrypted_size_bytes" BIGINT,
  ADD COLUMN IF NOT EXISTS "encryption_format" TEXT,
  ADD COLUMN IF NOT EXISTS "encryption_chunk_size" INTEGER,
  ADD COLUMN IF NOT EXISTS "nonce_prefix_base64" TEXT;

UPDATE "backup_files"
SET "encrypted_size_bytes" = "size_bytes"
WHERE "encrypted_size_bytes" IS NULL;

ALTER TABLE "backup_files"
  ALTER COLUMN "encryption_iv" DROP NOT NULL,
  ALTER COLUMN "encryption_tag" DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backup_files_plaintext_size_nonnegative') THEN
    ALTER TABLE "backup_files" ADD CONSTRAINT "backup_files_plaintext_size_nonnegative"
      CHECK ("plaintext_size_bytes" IS NULL OR "plaintext_size_bytes" >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backup_files_encrypted_size_positive') THEN
    ALTER TABLE "backup_files" ADD CONSTRAINT "backup_files_encrypted_size_positive"
      CHECK ("encrypted_size_bytes" IS NULL OR "encrypted_size_bytes" > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'backup_files_stream_chunk_valid') THEN
    ALTER TABLE "backup_files" ADD CONSTRAINT "backup_files_stream_chunk_valid"
      CHECK (
        "encryption_format" IS NULL OR
        (
          "encryption_format" = 'ISCENC01' AND
          "encryption_chunk_size" BETWEEN 65536 AND 16777216 AND
          "nonce_prefix_base64" IS NOT NULL
        )
      );
  END IF;
END $$;

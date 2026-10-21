CREATE TABLE IF NOT EXISTS "backup_storage_ledgers" (
  "user_id" TEXT PRIMARY KEY,
  "used_bytes" BIGINT NOT NULL DEFAULT 0 CHECK ("used_bytes" >= 0),
  "reserved_bytes" BIGINT NOT NULL DEFAULT 0 CHECK ("reserved_bytes" >= 0),
  "file_count" INTEGER NOT NULL DEFAULT 0 CHECK ("file_count" >= 0),
  "snapshot_count" INTEGER NOT NULL DEFAULT 0 CHECK ("snapshot_count" >= 0),
  "last_calculated_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "storage_reservations" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "backup_id" TEXT NOT NULL,
  "bytes" BIGINT NOT NULL CHECK ("bytes" > 0),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE','COMMITTED','RELEASED','EXPIRED')),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "committed_at" TIMESTAMP(3),
  "released_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_storage_reservations_user_status"
  ON "storage_reservations"("user_id", "status");
CREATE INDEX IF NOT EXISTS "idx_storage_reservations_backup"
  ON "storage_reservations"("backup_id");

CREATE TABLE IF NOT EXISTS "backup_files" (
  "id" TEXT PRIMARY KEY,
  "backup_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "relative_path" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" BIGINT NOT NULL CHECK ("size_bytes" >= 0),
  "plaintext_hash" TEXT NOT NULL,
  "ciphertext_hash" TEXT NOT NULL,
  "encryption_iv" TEXT NOT NULL,
  "encryption_tag" TEXT NOT NULL,
  "object_key" TEXT UNIQUE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','UPLOADING','VERIFIED','FAILED')),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_backup_files_backup_status"
  ON "backup_files"("backup_id", "status");

CREATE TABLE IF NOT EXISTS "backup_policies" (
  "user_id" TEXT NOT NULL,
  "device_id" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT TRUE,
  "schedule" TEXT NOT NULL DEFAULT '0 2 * * *',
  "wifi_only" BOOLEAN NOT NULL DEFAULT TRUE,
  "charging_only" BOOLEAN NOT NULL DEFAULT FALSE,
  "minimum_battery_percent" INTEGER NOT NULL DEFAULT 20 CHECK ("minimum_battery_percent" BETWEEN 0 AND 100),
  "selected_folders" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "retention_days" INTEGER NOT NULL DEFAULT 30 CHECK ("retention_days" BETWEEN 1 AND 3650),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("user_id", "device_id")
);

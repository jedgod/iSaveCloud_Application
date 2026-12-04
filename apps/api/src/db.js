const { Pool } = require('pg');

function getConnectionConfig() {
  if (process.env.DATABASE_URL) {
    return {
      connectionString: process.env.DATABASE_URL,
    };
  }

  return {
    host: process.env.PGHOST || 'localhost',
    port: process.env.PGPORT ? Number(process.env.PGPORT) : 5432,
    user: process.env.PGUSER || 'isavecloud',
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'isavecloud',
  };
}

const connectionConfig = getConnectionConfig();
const pool = new Pool({
  ...connectionConfig,
  connectionTimeoutMillis: 5000,
  ...(process.env.NODE_ENV === 'test' ? {statement_timeout: 15000, lock_timeout: 5000} : {}),
});
// An idle connection that the database closes (restart, failover) emits 'error' on the pool; without a listener that crashes the whole API process.
pool.on('error', (error) => console.error('[db] idle client error:', error.message));
const connect = pool.connect.bind(pool);
pool.connect = function guardedConnect(callback) {
  if (process.env.NODE_ENV === 'test' || process.env.RUN_DB_TESTS === '1') {
    const database = connectionConfig.connectionString ? decodeURIComponent(new URL(connectionConfig.connectionString).pathname.slice(1)) : connectionConfig.database;
    if (!/(?:test|scratch)/i.test(String(database || ''))) {
      const error = new Error('Refused test connection: an explicitly named test/scratch database is required.');
      if (typeof callback === 'function') {queueMicrotask(() => callback(error));return;}
      return Promise.reject(error);
    }
  }
  return connect(callback);
};

async function initializeDatabase() {
  // Runtime compatibility bootstrap for the Prisma camelCase schema.
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

  await pool.query(`
    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW."updatedAt" = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);

  await pool.query(`DROP TRIGGER IF EXISTS users_set_updated_at ON users`);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP
  `);

  await pool.query(`
    CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at()
  `);

  // Ensure core device tables exist before triggers, ALTERs, and indexes run.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      model TEXT,
      imei TEXT,
      "serialNumber" TEXT,
      status TEXT NOT NULL DEFAULT 'OFFLINE',
      "storageUsedGb" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "storageTotalGb" DOUBLE PRECISION NOT NULL DEFAULT 128,
      "wipeProtectionEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
      "factoryResetProtectionEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
      "remoteLockEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
      "monitoringEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_catalog (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      device_type TEXT NOT NULL,
      brand TEXT NOT NULL,
      model TEXT NOT NULL,
      model_number TEXT,
      tac_prefix TEXT,
      os_family TEXT,
      image_url TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT now()
    )
  `);

  await pool.query(`
    ALTER TABLE devices
    ADD COLUMN IF NOT EXISTS registration_source TEXT DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS brand TEXT,
    ADD COLUMN IF NOT EXISTS model_number TEXT,
    ADD COLUMN IF NOT EXISTS serial_number_encrypted TEXT,
    ADD COLUMN IF NOT EXISTS imei_encrypted TEXT,
    ADD COLUMN IF NOT EXISTS imei_hash TEXT,
    ADD COLUMN IF NOT EXISTS os_family TEXT,
    ADD COLUMN IF NOT EXISTS os_version TEXT,
    ADD COLUMN IF NOT EXISTS storage_capacity TEXT,
    ADD COLUMN IF NOT EXISTS color TEXT,
    ADD COLUMN IF NOT EXISTS device_image_url TEXT,
    ADD COLUMN IF NOT EXISTS custom_image_url TEXT,
    ADD COLUMN IF NOT EXISTS trust_status TEXT DEFAULT 'pending'
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_catalog_model_number
      ON device_catalog (model_number)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_catalog_tac_prefix
      ON device_catalog (tac_prefix)
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_device_catalog_seed_identity
      ON device_catalog (
        lower(device_type),
        lower(brand),
        lower(model),
        COALESCE(lower(model_number), ''),
        COALESCE(tac_prefix, ''),
        COALESCE(lower(os_family), '')
      )
  `);

  await pool.query(`
    INSERT INTO device_catalog (
      device_type, brand, model, model_number, tac_prefix, os_family, image_url
    )
    VALUES
      ('phone', 'Apple', 'iPhone 14', 'A2649', '35912345', 'iOS', '/devices/generic-phone.svg'),
      ('phone', 'Apple', 'iPhone 14', 'A2882', NULL, 'iOS', '/devices/generic-phone.svg'),
      ('phone', 'Samsung', 'Galaxy S24', 'SM-S921U', NULL, 'Android', '/devices/generic-phone.svg'),
      ('tablet', 'Apple', 'iPad Pro', 'A2436', NULL, 'iPadOS', '/devices/generic-phone.svg'),
      ('laptop', 'Apple', 'MacBook Pro', NULL, NULL, 'macOS', '/devices/generic-computer.svg'),
      ('desktop', 'Windows', 'Desktop Computer', NULL, NULL, 'Windows', '/devices/generic-computer.svg')
    ON CONFLICT DO NOTHING
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_commands (
      id TEXT PRIMARY KEY,
      "userId" TEXT,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      command TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      reason TEXT,
      payload JSONB,
      result JSONB,
      "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "sentAt" TIMESTAMP(3),
      "acknowledgedAt" TIMESTAMP(3),
      "completedAt" TIMESTAMP(3),
      "failedAt" TIMESTAMP(3),
      "expiresAt" TIMESTAMP(3),
      "failureReason" TEXT
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_audit_logs (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT,
      "commandId" TEXT,
      action TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      metadata JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_security_events (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      metadata JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_storage_events (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      data_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL DEFAULT 0,
      metadata JSONB DEFAULT '{}',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_heartbeats (
      id TEXT PRIMARY KEY,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      battery INTEGER,
      gps JSONB,
      rooted BOOLEAN,
      charging BOOLEAN,
      network TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`DROP TRIGGER IF EXISTS devices_set_updated_at ON devices`);
  await pool.query(`
    CREATE TRIGGER devices_set_updated_at
    BEFORE UPDATE ON devices
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at()
  `);

  await pool.query(`
    ALTER TABLE device_commands
    ADD COLUMN IF NOT EXISTS "userId" TEXT
  `);

  await pool.query(`
    ALTER TABLE device_commands
    ADD COLUMN IF NOT EXISTS result JSONB
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_locations (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      address TEXT,
      accuracy DOUBLE PRECISION,
      battery INTEGER,
      "networkType" TEXT,
      source TEXT NOT NULL DEFAULT 'DEVICE_AGENT',
      "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_devices_user_id
      ON devices("userId")
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_commands_device_id
      ON device_commands("deviceId", "issuedAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_locations_device_id
      ON device_locations("deviceId", "recordedAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_locations_user_id
      ON device_locations("userId", "recordedAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_audit_logs_device_id
      ON device_audit_logs("deviceId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_security_events_device_time
      ON device_security_events("deviceId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_security_events_user_time
      ON device_security_events("userId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_storage_events_device_time
      ON device_storage_events("deviceId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_storage_events_user_time
      ON device_storage_events("userId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_device_heartbeats_device_id
      ON device_heartbeats("deviceId", "createdAt" DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS client_telemetry_events (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      case_id TEXT,
      format TEXT,
      selected_endpoint TEXT,
      attempted_endpoints JSONB,
      user_agent TEXT,
      metadata JSONB,
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_client_telemetry_category_created_at
      ON client_telemetry_events(category, created_at DESC)
  `);

  // Some migration histories left recovery_evidence.type as enum BackupType.
  // Recovery writes values like CASE_OPENED/CLOUD_BACKUP_SNAPSHOT, so force TEXT.
  await pool.query(`
    DO $$
    BEGIN
      IF to_regclass('public.recovery_evidence') IS NOT NULL THEN
        ALTER TABLE recovery_evidence
        ALTER COLUMN type TYPE TEXT USING type::text;
      END IF;
    END $$;
  `);
}

module.exports = {
  pool,
  initializeDatabase,
};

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
    password: process.env.PGPASSWORD || 'Etikese1986',
    database: process.env.PGDATABASE || 'isavecloud',
  };
}

const pool = new Pool({
  ...getConnectionConfig(),
});

async function initializeDatabase() {
  // Runtime compatibility bootstrap for the Prisma camelCase schema.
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
    ALTER TABLE recovery_evidence
    ALTER COLUMN type TYPE TEXT USING type::text
  `);
}

module.exports = {
  pool,
  initializeDatabase,
};

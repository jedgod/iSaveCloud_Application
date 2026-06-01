const { Pool } = require('pg');

async function main() {
  const pool = new Pool({
    connectionString:
      process.env.DATABASE_URL ||
      'postgresql://isavecloud:Etikese1986@localhost:5432/isavecloud',
  });

  const sql = `
DROP TABLE IF EXISTS restore_jobs CASCADE;
DROP TABLE IF EXISTS trusted_contacts CASCADE;
DROP TABLE IF EXISTS recovery_location_points CASCADE;
DROP TABLE IF EXISTS backup_transfers CASCADE;
DROP TABLE IF EXISTS device_backups CASCADE;
DROP TABLE IF EXISTS recovery_evidence CASCADE;
DROP TABLE IF EXISTS recovery_cases CASCADE;
DROP TABLE IF EXISTS device_heartbeats CASCADE;
DROP TABLE IF EXISTS device_audit_logs CASCADE;
DROP TABLE IF EXISTS device_commands CASCADE;
DROP TABLE IF EXISTS devices CASCADE;
DROP TABLE IF EXISTS users CASCADE;
`;

  await pool.query(sql);
  console.log('Dropped recovery/device/auth tables for clean Express init');
  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

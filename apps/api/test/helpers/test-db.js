const { Pool } = require('pg');

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is required to run MFA integration tests. See apps/api/.env.test.');
}

if (!process.env.TEST_DATABASE_URL.includes('test')) {
  throw new Error('TEST_DATABASE_URL does not look like a dedicated test database (no "test" in its name). Refusing to run destructive tests against it.');
}

const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });

async function resetTestDatabase() {
  await pool.query(`
    TRUNCATE TABLE
      auth_mfa_challenges,
      user_mfa_recovery_codes,
      user_mfa_settings,
      auth_sessions,
      device_audit_logs,
      devices,
      users
    RESTART IDENTITY CASCADE
  `);
}

async function closeTestDatabase() {
  await pool.end();
}

module.exports = {
  testDb: pool,
  resetTestDatabase,
  closeTestDatabase,
};

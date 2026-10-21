const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../.env')});
dotenv.config({path: path.resolve(__dirname, '../../../.env'), override: false});

const {pool} = require('../src/db');

async function main() {
  const migration = fs.readFileSync(
    path.resolve(__dirname, '../db/migrations/20260801_mfa_hardening.sql'),
    'utf8',
  );
  await pool.query(migration);

  const tables = await pool.query(
    `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1)
      ORDER BY table_name
    `,
    [['user_mfa_settings', 'user_mfa_recovery_codes', 'auth_mfa_challenges', 'auth_sessions']],
  );

  const actual = tables.rows.map(row => row.table_name);
  if (actual.length !== 4) {
    throw new Error(`MFA hardening schema verification failed: found ${actual.join(', ')}`);
  }

  const columns = await pool.query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'auth_sessions'
        AND column_name = ANY($1)
    `,
    [['authenticated_at', 'password_verified_at', 'mfa_verified_at', 'last_step_up_at']],
  );
  if (columns.rows.length !== 4) {
    throw new Error('auth_sessions step-up columns were not applied.');
  }

  console.log(`MFA hardening schema ready: ${actual.join(', ')}`);
}

main()
  .catch(error => {
    console.error('Failed to apply MFA hardening migration:', error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

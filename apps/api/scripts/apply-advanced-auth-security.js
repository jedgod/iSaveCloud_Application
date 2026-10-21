const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../.env')});
dotenv.config({path: path.resolve(__dirname, '../../../.env'), override: false});

const {pool} = require('../src/db');

async function main() {
  const migration = fs.readFileSync(
    path.resolve(__dirname, '../db/migrations/20260802_advanced_auth_security.sql'),
    'utf8',
  );
  await pool.query(migration);

  const expectedTables = [
    'user_passkeys',
    'webauthn_challenges',
    'trusted_devices',
    'trusted_device_approval_requests',
    'auth_risk_events',
    'auth_risk_assessments',
    'push_mfa_devices',
    'push_mfa_challenges',
  ];

  const tables = await pool.query(
    `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1)
      ORDER BY table_name
    `,
    [expectedTables],
  );

  const actual = tables.rows.map(row => row.table_name);
  if (actual.length !== expectedTables.length) {
    throw new Error(`Advanced-auth schema verification failed: found ${actual.join(', ')}`);
  }

  console.log(`Advanced-auth schema ready: ${actual.join(', ')}`);
}

main()
  .catch(error => {
    console.error('Failed to apply advanced-auth security migration:', error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

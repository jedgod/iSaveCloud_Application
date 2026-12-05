'use strict';
/**
 * Builds the schema of the disposable isavecloud_remote_test database, connected as its own role (never as isavecloud).
 *
 *   1. baseline: the repo's Prisma migrations, the application's own schema bootstrap, and every apps/api/db/migrations file before the
 *      R7 lock work (the same order as test/helpers/scratch-global-setup.js);
 *   2. then, one by one and reported: 20261207_r7_command_results, 20261208_r6_agent_applications, 20261209_r7_device_hardening
 *      (the agent's hardening report route needs it) and 20261210_r7_android_lock_delivery.
 *
 * Refuses to run on a database that already has tables, so it can never be pointed at a populated database by mistake.
 * Usage: node scripts/remote-test/build-db.cjs
 */
const fs = require('fs');
const path = require('path');
const { loadRemoteTestEnv, API } = require('./env.cjs');

const LOCK_MIGRATIONS = ['20261207_r7_command_results.sql', '20261208_r6_agent_applications.sql', '20261209_r7_device_hardening.sql', '20261210_r7_android_lock_delivery.sql'];

async function main() {
  const env = loadRemoteTestEnv();
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: env.url, max: 2, statement_timeout: 60000 });
  let db;
  try {
    const who = (await pool.query('SELECT current_database() AS db, current_user AS role, (SELECT count(*)::int FROM information_schema.tables WHERE table_schema NOT IN (\'pg_catalog\',\'information_schema\')) AS tables')).rows[0];
    console.log(`Connected to ${who.db} as ${who.role}.`);
    if (who.db !== env.name || who.role !== env.name) throw new Error('wrong database or role');
    if (who.tables > 0) throw new Error(`${who.db} already has ${who.tables} tables: drop and recreate it before building again`);

    const { applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults } = require(path.join(API, 'test/helpers/scratch-db.js'));
    const phase = async (name, run) => { process.stdout.write(`- ${name}… `); await run(); console.log('done'); };
    await phase('Prisma migrations', () => applyRepoMigrations(pool));
    db = require(path.join(API, 'src/db'));
    await phase('application schema bootstrap', () => db.initializeDatabase());
    const auth = require(path.join(API, 'src/routes/auth'));
    await phase('auth columns', () => auth.ensureAuthColumns());
    await phase('session schema', () => auth.ensureSessionSchema());
    await phase('ownership schema', () => require(path.join(API, 'src/services/ownership-documents')).ensureOwnershipDocumentSchema(db.pool));
    await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await phase('baseline SQL migrations (before the R7 lock work)', () => applyDbMigrations(pool, { skip: ['2026_billing_revenuecat.sql', ...LOCK_MIGRATIONS] }));
    for (const file of LOCK_MIGRATIONS) {
      await phase(file, () => pool.query(fs.readFileSync(path.join(API, 'db/migrations', file), 'utf8')));
    }
    await addUpdatedAtDefaults(pool);
    const check = (await pool.query(`SELECT to_regclass('r7.command_results') IS NOT NULL AS results, to_regclass('r6_agent_applications') IS NOT NULL AS apps,
      to_regclass('r7.command_wake_outbox') IS NOT NULL AS outbox, to_regclass('r7.agent_management_state') IS NOT NULL AS management,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema='r7' AND table_name='commands' AND column_name IN ('nonce','delivered_key_id')) AS lock_columns,
      (SELECT count(*)::int FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')) AS tables`)).rows[0];
    console.log('Schema check:', check);
  } finally {
    if (db) await db.pool.end();
    await pool.end();
  }
}

main().catch((error) => { console.error(`Build failed: ${error.message}`); process.exit(1); });

'use strict';
/**
 * Jest globalSetup for jest.scratch.config.js: runs the project's existing DB-backed suites against a throwaway
 * database instead of the shared test database (those suites TRUNCATE tables). Requires --runInBand so the
 * environment set here is visible to the tests.
 */
const path = require('path');
const dotenv = require('dotenv');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./scratch-db');

module.exports = async () => {
  dotenv.config({path: path.resolve(__dirname, '../../.env.test'), override: false});
  const scratch = await createScratchDatabase('isavecloud_existing_suites_test');
  globalThis.__SCRATCH__ = scratch;
  process.env.SCRATCH_DATABASE_URL = scratch.url;
  process.env.NODE_ENV = 'test';

  const {Pool} = require('pg');
  const pool = new Pool({connectionString: scratch.url, max: 2, connectionTimeoutMillis: 5000, statement_timeout: 15000, lock_timeout: 5000});
  let db;
  let completed = false;
  const phase = async (name, run) => {console.log(`[scratch setup] ${name}`);return run();};
  try {
    await phase('Prisma migrations', () => applyRepoMigrations(pool));
    // Bootstrap through the app's own schema code, on the same pool the app would use.
    db = require('../../src/db');
    await phase('application bootstrap', () => db.initializeDatabase());
    const auth = require('../../src/routes/auth');
    await phase('auth columns', () => auth.ensureAuthColumns());
    await phase('session schema', () => auth.ensureSessionSchema());
    await phase('ownership schema', () => require('../../src/services/ownership-documents').ensureOwnershipDocumentSchema(db.pool));
    await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await phase('API migrations', () => applyDbMigrations(pool, {skip: ['2026_billing_revenuecat.sql']}));
    await addUpdatedAtDefaults(pool);
    completed = true;
  } finally {
    if (db) await db.pool.end();
    await pool.end();
    if (!completed) {await scratch.drop();delete globalThis.__SCRATCH__;}
  }
};

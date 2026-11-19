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
  dotenv.config({path: path.resolve(__dirname, '../../.env.test'), override: true});
  const scratch = await createScratchDatabase('isavecloud_existing_suites_test');
  globalThis.__SCRATCH__ = scratch;
  process.env.SCRATCH_DATABASE_URL = scratch.url;
  process.env.NODE_ENV = 'test';

  const {Pool} = require('pg');
  const pool = new Pool({connectionString: scratch.url, max: 2});
  try {
    const {appPool} = await require('./schema-install').installSchema(pool);
    await addUpdatedAtDefaults(pool); // belt and braces; the 20261120 migration now does this too
    await appPool.end();
  } finally {
    await pool.end();
  }
};

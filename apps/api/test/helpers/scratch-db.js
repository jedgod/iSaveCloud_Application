'use strict';
/**
 * Creates (and later drops) a dedicated, uniquely named scratch PostgreSQL database on the same server as
 * TEST_DATABASE_URL, so integration tests never truncate or add tables to a shared/existing database.
 *
 * Opt-in: callers should skip unless RUN_DB_TESTS=1. Must be used BEFORE requiring ../src/db (its pool is
 * constructed from process.env.DATABASE_URL at require time).
 */
const crypto = require('crypto');
const {Pool} = require('pg');

function withDatabase(connectionString, database) {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

async function createScratchDatabase(prefix = 'isavecloud_scratch_test') {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) throw new Error('TEST_DATABASE_URL is required');
  const name = `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
  if (!/^[a-z0-9_]+$/.test(name) || !name.includes('test')) throw new Error('unsafe scratch database name');

  const admin = new Pool({connectionString: adminUrl, max: 1});
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }

  const url = withDatabase(adminUrl, name);
  process.env.DATABASE_URL = url;
  process.env.TEST_DATABASE_URL = url;

  return {
    name,
    url,
    async drop() {
      const dropper = new Pool({connectionString: withDatabase(adminUrl, new URL(adminUrl).pathname.slice(1)), max: 1});
      try {
        await dropper.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await dropper.end();
      }
    },
  };
}

module.exports = {createScratchDatabase};

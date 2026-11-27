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
  if (!/(?:test|scratch)/i.test(decodeURIComponent(new URL(adminUrl).pathname.slice(1)))) throw new Error('TEST_DATABASE_URL must name a dedicated test database, never a development or production database');
  const name = `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
  if (!/^[a-z0-9_]+$/.test(name) || !name.includes('test')) throw new Error('unsafe scratch database name');

  const admin = new Pool({connectionString: adminUrl, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 30000});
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

/**
 * Apply the repo's own Prisma migration SQL (apps/api/prisma/migrations) to a blank scratch database, so tests run
 * against the real table definitions rather than hand-written approximations.
 */
async function applyRepoMigrations(pool) {
  const fs = require('fs');
  const path = require('path');
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const folders = fs.readdirSync(dir).filter(d => fs.statSync(path.join(dir, d)).isDirectory()).sort();
  for (const folder of folders) {
    await pool.query(fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8'));
  }
}

/**
 * Apply apps/api/db/migrations/*.sql (MFA hardening, advanced auth, mobile/web parity, billing). They extend tables the
 * application bootstrap creates, so call this AFTER initializeDatabase()/ensureAuthColumns()/ensureSessionSchema().
 */
async function applyDbMigrations(pool, {skip = []} = {}) {
  const fs = require('fs');
  const path = require('path');
  const dir = path.resolve(__dirname, '../../db/migrations');
  let pending = fs.readdirSync(dir).filter(f => f.endsWith('.sql') && !skip.includes(f)).sort();
  // These files were written against an already-populated database and can depend on each other's objects, so retry
  // in passes; whatever still cannot apply is reported instead of silently skipped.
  let lastErrors = {};
  for (let pass = 0; pass < 4 && pending.length; pass += 1) {
    const next = [];
    lastErrors = {};
    for (const file of pending) {
      try {
        await pool.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (error) {
        next.push(file);
        lastErrors[file] = error.message;
      }
    }
    pending = next;
  }
  if (pending.length) {
    throw new Error(`Unapplied repo migrations: ${pending.map(f => `${f}: ${lastErrors[f]}`).join('; ')}`);
  }
}

/**
 * Prisma-managed @updatedAt columns are created NOT NULL with no database default (Prisma fills them client-side),
 * but the API's hand-written SQL inserts never set them. Give them a default so API inserts work against a database
 * built from the repo migrations. (Real deployments must have an equivalent default; verify before relying on this.)
 */
async function addUpdatedAtDefaults(pool) {
  const cols = await pool.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'updatedAt' AND is_nullable = 'NO' AND column_default IS NULL`,
  );
  for (const {table_name: table, column_name: column} of cols.rows) {
    await pool.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" SET DEFAULT NOW()`);
  }
  return cols.rows.length;
}

module.exports = {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults};

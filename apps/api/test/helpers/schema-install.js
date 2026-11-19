'use strict';
/**
 * The ONE definition of "how a clean database becomes an iSaveCloud API database", used by every scratch-database
 * test and by the schema tooling, so install order can never drift between suites.
 *
 * Order (each step depends on the previous):
 *   1. prisma/migrations/*      -> users, devices, recovery_*, device_*, backup_* ... (Prisma-managed)
 *   2. application bootstrap    -> runtime-created tables/columns (db.js, auth.js, ownership documents)
 *   3. db/migrations/*.sql      -> MFA hardening, advanced auth, mobile/web parity, billing, reconciliation (v8.3)
 *
 * IMPORTANT: process.env.DATABASE_URL must already point at the target database BEFORE this module is first used,
 * because ../../src/db builds its pool at require time. Never call this against a database that holds real data.
 */
const fs = require('fs');
const path = require('path');

const API_DIR = path.resolve(__dirname, '../..');

function listSql(dir, {skip = [], only = null} = {}) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.sql') && !skip.includes(f) && (!only || only.includes(f))).sort();
}

async function applyPrismaMigrations(pool) {
  const dir = path.join(API_DIR, 'prisma', 'migrations');
  const folders = fs.readdirSync(dir).filter(d => fs.statSync(path.join(dir, d)).isDirectory()).sort();
  for (const folder of folders) {
    await pool.query(fs.readFileSync(path.join(dir, folder, 'migration.sql'), 'utf8'));
  }
  return folders;
}

/** Retry in passes: some db/migrations were written against a populated database and depend on each other. */
async function applyDbMigrations(pool, {skip = [], only = null} = {}) {
  const dir = path.join(API_DIR, 'db', 'migrations');
  let pending = listSql(dir, {skip, only});
  const applied = [];
  let lastErrors = {};
  for (let pass = 0; pass < 4 && pending.length; pass += 1) {
    const next = [];
    lastErrors = {};
    for (const file of pending) {
      try {
        await pool.query(fs.readFileSync(path.join(dir, file), 'utf8'));
        applied.push(file);
      } catch (error) {
        next.push(file);
        lastErrors[file] = error.message;
      }
    }
    pending = next;
  }
  if (pending.length) {
    throw new Error(`Unapplied db/migrations: ${pending.map(f => `${f}: ${lastErrors[f]}`).join('; ')}`);
  }
  return applied;
}

async function bootstrapApplication(pool) {
  const db = require('../../src/db');
  await db.initializeDatabase();
  const auth = require('../../src/routes/auth');
  await auth.ensureAuthColumns();
  await auth.ensureSessionSchema();
  await require('../../src/services/ownership-documents').ensureOwnershipDocumentSchema(db.pool);
  // Columns that application code and db/migrations both assume already exist.
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await pool.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
  return db;
}

/**
 * Full clean install. `pool` must be a pg Pool connected to the SAME database as process.env.DATABASE_URL.
 * Returns what was applied so callers/tests can assert on it.
 */
async function installSchema(pool, options = {}) {
  const prisma = await applyPrismaMigrations(pool);
  const db = await bootstrapApplication(pool);
  const migrations = await applyDbMigrations(pool, options);
  return {prisma, migrations, appPool: db.pool};
}

module.exports = {API_DIR, applyPrismaMigrations, applyDbMigrations, bootstrapApplication, installSchema, listSql};

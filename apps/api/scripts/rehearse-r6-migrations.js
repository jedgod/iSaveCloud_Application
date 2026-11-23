#!/usr/bin/env node
'use strict';
/**
 * Rehearses the additive R6/R7 migrations on a brand-new, throw-away PostgreSQL database.
 *   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/postgres_test R6_DISPOSABLE_DB_CONFIRMED=YES node scripts/rehearse-r6-migrations.js
 * Steps: create scratch DB -> base schema (prisma migrations) -> each R6/R7 migration in filename order -> run them ALL AGAIN
 * (idempotency) -> check expected objects exist -> drop the scratch DB. It never touches the database named in the URL except to
 * CREATE/DROP its own scratch database, refuses non-local hosts, and applies nothing to production.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { createScratchDatabase, applyRepoMigrations } = require('../test/helpers/scratch-db');

const MIGRATIONS = path.resolve(__dirname, '../db/migrations');
const PATTERN = /^2026112\d_(r6|r7)_.*\.sql$/;
const EXPECTED = ['r6_device_keys', 'r6_challenges', 'r6_request_nonces', 'r6_audit', 'r6_rate_limits'];
const EXPECTED_R7 = ['r7.audit_chain', 'r7.audit_checkpoints'];

function assertSafe(env = process.env) {
  if (env.R6_DISPOSABLE_DB_CONFIRMED !== 'YES') throw new Error('Set R6_DISPOSABLE_DB_CONFIRMED=YES after confirming TEST_DATABASE_URL is a disposable server');
  if (!env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required');
  const host = new URL(env.TEST_DATABASE_URL).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error(`Refusing non-local database host: ${host}`);
  if (/prod/i.test(env.TEST_DATABASE_URL)) throw new Error('Refusing an apparent production connection string');
}

async function main() {
  assertSafe();
  const files = fs.readdirSync(MIGRATIONS).filter((f) => PATTERN.test(f)).sort();
  if (!files.length) throw new Error('No R6/R7 migrations found');
  const scratch = await createScratchDatabase('isavecloud_r6_rehearsal_test');
  const pool = new Pool({ connectionString: scratch.url, max: 1 });
  const report = { database: scratch.name, files, firstPass: 'pending', secondPass: 'pending', objects: {}, ok: false };
  try {
    await applyRepoMigrations(pool);
    for (const pass of ['firstPass', 'secondPass']) {
      for (const f of files) {
        try { await pool.query(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8')); }
        catch (e) { report[pass] = `FAILED in ${f}: ${e.message}`; throw e; }
      }
      report[pass] = 'ok';
    }
    for (const t of EXPECTED) report.objects[t] = Boolean((await pool.query('SELECT to_regclass($1) AS t', [t])).rows[0].t);
    for (const t of EXPECTED_R7) report.objects[t] = Boolean((await pool.query('SELECT to_regclass($1) AS t', [t])).rows[0].t);
    report.ok = Object.values(report.objects).every(Boolean);
  } finally {
    await pool.end().catch(() => {});
    await scratch.drop().catch((e) => console.error(`Could not drop ${scratch.name}: ${e.message}`));
    console.log(JSON.stringify(report, null, 2));
  }
  process.exit(report.ok ? 0 : 1);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { assertSafe, main };

'use strict';
/**
 * Applies prisma/migrations/<name>/migration.sql files in name order, once each, inside a transaction.
 * Applied migrations are recorded with a SHA-256 checksum in mdm._migrations; a changed, already-applied file is refused
 * (never edit an applied migration; add a new one). A session advisory lock keeps two deploys from racing.
 *
 *   node scripts/apply-migrations.js            apply what is pending
 *   node scripts/apply-migrations.js --status   list applied/pending, change nothing
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {Client} = require('pg');

const DIR = path.join(__dirname, '..', 'prisma', 'migrations');

function listMigrations() {
  return fs.readdirSync(DIR, {withFileTypes: true})
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(DIR, entry.name, 'migration.sql')))
    .map(entry => {
      // A UTF-8 BOM (Windows editors) must not change the checksum or break the SQL.
      const sql = fs.readFileSync(path.join(DIR, entry.name, 'migration.sql'), 'utf8').replace(/^﻿/, '');
      return {name: entry.name, sql, checksum: crypto.createHash('sha256').update(sql).digest('hex')};
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function main({connectionString = process.env.DATABASE_URL, statusOnly = false} = {}) {
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const client = new Client({connectionString: connectionString.replace(/\?schema=\w+/, '')});
  await client.connect();
  const report = {applied: [], pending: []};
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', ['mdm-migrations']);
    await client.query('CREATE SCHEMA IF NOT EXISTS mdm');
    await client.query(`CREATE TABLE IF NOT EXISTS mdm._migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map((await client.query('SELECT name, checksum FROM mdm._migrations')).rows.map(row => [row.name, row.checksum]));
    for (const migration of listMigrations()) {
      if (done.has(migration.name)) {
        if (done.get(migration.name) !== migration.checksum) throw new Error(`Migration ${migration.name} was edited after it was applied. Add a new migration instead.`);
        continue;
      }
      report.pending.push(migration.name);
      if (statusOnly) continue;
      try {
        await client.query('BEGIN');
        await client.query(migration.sql);
        await client.query('INSERT INTO mdm._migrations (name, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
        await client.query('COMMIT');
        report.applied.push(migration.name);
        report.pending.pop();
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migration ${migration.name} failed and was rolled back: ${error.message}`);
      }
    }
    return report;
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', ['mdm-migrations']).catch(() => undefined);
    await client.end();
  }
}

module.exports = {main, listMigrations};

if (require.main === module) {
  require('dotenv').config();
  main({statusOnly: process.argv.includes('--status')})
    .then(report => { console.log(JSON.stringify(report)); })
    .catch(error => { console.error(error.message); process.exit(1); });
}

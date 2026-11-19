#!/usr/bin/env node
'use strict';
/**
 * Schema-only fingerprint of a PostgreSQL database. READ-ONLY and DATA-FREE.
 *
 * What it reads: pg_catalog / information_schema metadata only (table, column, type, nullability, default, constraint,
 * index and trigger DEFINITIONS, plus migration-history tables if present as table/column SHAPE). It never selects rows
 * from application tables, never reads users, tokens, secrets or customer data, and it opens the session with
 * `default_transaction_read_only = on`, so the server itself will reject any write.
 *
 * Usage (run it against production yourself; share only the JSON file it writes):
 *   node scripts/schema-fingerprint.js --database-url "postgresql://..." --out prod-schema.json
 *   node scripts/schema-fingerprint.js --out clean-install-schema.json      # fingerprint of a fresh scratch install
 *
 * Then compare:  node scripts/schema-diff.js clean-install-schema.json prod-schema.json
 *
 * Column DEFAULT expressions are included because they are schema; they can in principle embed literals, so skim the
 * file before sharing. Connection strings are never written to the output.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const arg = name => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : undefined;
};

async function fingerprint(pool) {
  const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
  const schemaFilter = `n.nspname = 'public'`;

  const tables = await q(`
    SELECT c.relname AS name, c.relkind AS kind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${schemaFilter} AND c.relkind IN ('r','p','v','m') ORDER BY c.relname`);

  const columns = await q(`
    SELECT table_name, column_name, ordinal_position, data_type, udt_name, is_nullable, column_default,
           character_maximum_length, numeric_precision, numeric_scale
      FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);

  const constraints = await q(`
    SELECT c.relname AS table_name, con.conname AS name, con.contype AS type, pg_get_constraintdef(con.oid) AS definition
      FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${schemaFilter} ORDER BY c.relname, con.conname`);

  const indexes = await q(`SELECT tablename AS table_name, indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname`);

  const triggers = await q(`
    SELECT c.relname AS table_name, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${schemaFilter} AND NOT t.tgisinternal ORDER BY c.relname, t.tgname`);

  const enums = await q(`
    SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' GROUP BY t.typname ORDER BY t.typname`);

  const extensions = await q(`SELECT extname AS name, extversion AS version FROM pg_extension ORDER BY extname`);
  const server = (await q(`SHOW server_version`))[0].server_version;

  // Migration history: report which well-known tracking tables exist and their COLUMN SHAPE only (never row contents).
  const historyTables = tables.map(t => t.name).filter(n => /^(_prisma_migrations|schema_migrations|migrations|knex_migrations)$/i.test(n));

  return {
    fingerprintVersion: 1,
    generatedAt: new Date().toISOString(),
    serverVersion: server,
    tables,
    columns,
    constraints,
    indexes,
    triggers,
    enums,
    extensions,
    migrationHistoryTables: historyTables,
  };
}

async function main() {
  const out = arg('--out');
  if (!out) throw new Error('--out <file.json> is required');
  const url = arg('--database-url');
  const {Pool} = require('pg');

  if (url) {
    // Read-only session: the server rejects any write even if this script were modified.
    const pool = new Pool({connectionString: url, max: 1, options: '-c default_transaction_read_only=on'});
    try {
      const result = await fingerprint(pool);
      fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2));
      console.log(`wrote ${out}: ${result.tables.length} tables, ${result.columns.length} columns (schema only)`);
    } finally {
      await pool.end();
    }
    return;
  }

  // No URL: fingerprint a fresh scratch install of this repo.
  const dotenv = require('dotenv');
  dotenv.config({path: path.resolve(__dirname, '../.env.test')});
  const {createScratchDatabase} = require('../test/helpers/scratch-db');
  const scratch = await createScratchDatabase('isavecloud_fingerprint_test');
  const pool = new Pool({connectionString: scratch.url, max: 2});
  let appPool;
  try {
    const installed = await require('../test/helpers/schema-install').installSchema(pool);
    appPool = installed.appPool;
    const result = await fingerprint(pool);
    fs.writeFileSync(path.resolve(out), JSON.stringify(result, null, 2));
    console.log(`wrote ${out}: ${result.tables.length} tables, ${result.columns.length} columns (clean install of this repo)`);
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    await pool.end();
    await scratch.drop();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('FAILED:', error.message);
    process.exit(1);
  });
}

module.exports = {fingerprint};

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
 * REDACTION (on by default; --keep-literals disables it for a file you will review yourself):
 *   - String literals inside column DEFAULT expressions are replaced with '<redacted>' (types, casts, functions,
 *     numbers and booleans are kept, so nextval(), now(), gen_random_uuid(), true, 0 ... still compare correctly).
 *   - Table/column names, types, nullability, constraints, indexes, triggers and foreign keys are kept intact.
 *   - Constraint / index / trigger DEFINITIONS that contain string literals (e.g. CHECK (status IN ('A','B'))) are kept
 *     because they are schema, but are listed under "reviewNotes.definitionsWithLiterals" so you can inspect them.
 *   - Column, table and schema COMMENTS are never read. Row data is never read. Connection strings are never written.
 *   - Migration history is captured as migration NAMES and finished/rolled-back flags only (from _prisma_migrations),
 *     never any other column. Disable with --no-migration-history.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const arg = name => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : undefined;
};

const SAFE_DEFAULT = /^(nextval\(|now\(\)|CURRENT_TIMESTAMP|CURRENT_DATE|gen_random_uuid\(\)|uuid_generate_v\d\(\)|true$|false$|NULL$|-?\d+(\.\d+)?$)/i;

/** Replace string literals in a column default with a placeholder, keeping casts and everything else. */
function redactDefault(value) {
  if (value == null) return null;
  const text = String(value);
  if (SAFE_DEFAULT.test(text.trim())) return text;
  return text.replace(/'(?:[^']|'')*'/g, "'<redacted>'");
}

const hasLiteral = text => /'(?:[^']|'')*'/.test(String(text || ''));

async function fingerprint(pool, {keepLiterals = false, migrationHistory = true} = {}) {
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
    SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' GROUP BY t.typname ORDER BY t.typname`);

  const extensions = await q(`SELECT extname AS name, extversion AS version FROM pg_extension ORDER BY extname`);
  const server = (await q(`SHOW server_version`))[0].server_version;

  // Migration history: report which well-known tracking tables exist and their COLUMN SHAPE only (never row contents).
  const historyTables = tables.map(t => t.name).filter(n => /^(_prisma_migrations|schema_migrations|migrations|knex_migrations)$/i.test(n));
  // Names and flags only: never checksums, logs or any other column of the history table.
  let migrationNames = null;
  if (migrationHistory && historyTables.includes('_prisma_migrations')) {
    try {
      migrationNames = (await q(`SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM _prisma_migrations ORDER BY started_at`)).map(r => ({name: r.name, finished: r.finished, rolledBack: r.rolledBack}));
    } catch {
      migrationNames = null;
    }
  }
  // Privilege evidence: what THIS role can do, from catalog functions. Evidence, not proof (functions/sequences/default
  // privileges are not checked). Custom role names are not written; only pg_* membership names are kept.
  let privilegeEvidence = null;
  try {
    const role = (await q(`SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, has_schema_privilege(current_user, 'public', 'CREATE') AS create_public
                              FROM pg_roles r WHERE r.rolname = current_user`))[0];
    const memberships = (await q(`SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
                                   WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user) ORDER BY 1`)).map(r => (/^pg_/.test(r.rolname) ? r.rolname : '<custom-role>'));
    const tablePrivs = (await q(`SELECT c.relname AS "table",
        has_table_privilege(current_user, c.oid, 'SELECT') AS "select", has_table_privilege(current_user, c.oid, 'INSERT') AS "insert",
        has_table_privilege(current_user, c.oid, 'UPDATE') AS "update", has_table_privilege(current_user, c.oid, 'DELETE') AS "delete",
        has_table_privilege(current_user, c.oid, 'TRUNCATE') AS "truncate", has_table_privilege(current_user, c.oid, 'REFERENCES') AS "references",
        has_table_privilege(current_user, c.oid, 'TRIGGER') AS "trigger"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY c.relname`))
      .map(r => ({schema: 'public', ...r}));
    const writes = tablePrivs.some(t => t.insert || t.update || t.delete || t.truncate);
    privilegeEvidence = {
      isSuperuser: role.rolsuper, canCreateDatabase: role.rolcreatedb, canCreateRole: role.rolcreaterole, canCreateInPublic: role.create_public,
      roleMemberships: memberships, tablePrivilegeSummary: tablePrivs, verifiedAt: new Date().toISOString(),
      verifiedReadOnly: !role.rolsuper && !role.rolcreatedb && !role.rolcreaterole && !role.create_public && !writes && !memberships.includes('pg_write_all_data'),
    };
  } catch {
    privilegeEvidence = null;
  }
  const definitionsWithLiterals = [
    ...constraints.filter(c => hasLiteral(c.definition)).map(c => `constraint ${c.table_name}.${c.name}`),
    ...indexes.filter(i => hasLiteral(i.definition)).map(i => `index ${i.table_name}.${i.name}`),
    ...triggers.filter(t => hasLiteral(t.definition)).map(t => `trigger ${t.table_name}.${t.name}`),
  ];

  return {
    fingerprintVersion: 1,
    generatedAt: new Date().toISOString(),
    serverVersion: server,
    redactedDefaults: !keepLiterals,
    tables,
    columns: keepLiterals ? columns : columns.map(c => ({...c, column_default: redactDefault(c.column_default)})),
    constraints,
    indexes,
    triggers,
    enums,
    extensions,
    migrationHistoryTables: historyTables,
    migrationHistory: migrationNames,
    privilegeEvidence,
    reviewNotes: {
      note: 'Definitions below contain string literals; they are kept because they are schema. Inspect before sharing.',
      definitionsWithLiterals,
    },
  };
}

/** --format contract writes the v8.3 contract (scripts/contract/prod-schema.schema.json); default is the legacy shape. */
function writeOutput(out, result, source) {
  const format = arg('--format') || 'legacy';
  if (!['legacy', 'contract'].includes(format)) throw new Error('--format must be legacy or contract');
  const payload = format === 'contract' ? require('./fingerprint-contract').toContract(result, {source: arg('--source') || source}) : result;
  fs.writeFileSync(path.resolve(out), JSON.stringify(payload, null, 2));
}

async function main() {
  const out = arg('--out');
  if (!out) throw new Error('--out <file.json> is required');
  // --database-url-env NAME reads the URL from an environment variable so it never appears on the process command line.
  const envName = arg('--database-url-env');
  if (envName && args.includes('--database-url')) throw new Error('use either --database-url or --database-url-env, not both');
  if (args.includes('--database-url-env') && (!envName || envName.startsWith('--') || !process.env[envName])) {
    throw new Error(`--database-url-env needs the NAME of an environment variable that is set in THIS session. Nothing was contacted.`);
  }
  const wantsUrl = args.includes('--database-url') || args.includes('--database-url-env');
  const url = envName ? process.env[envName] : arg('--database-url');
  if (wantsUrl && (!url || url.startsWith('--') || !/^postgres(ql)?:\/\//i.test(url))) {
    // An empty environment variable expands to nothing, so the next flag would be taken as the URL. Never guess.
    throw new Error('--database-url needs a postgres:// or postgresql:// URL (is the environment variable set in THIS session?). Nothing was contacted.');
  }
  const {Pool} = require('pg');

  if (url) {
    // Read-only session: the server rejects any write even if this script were modified.
    const pool = new Pool({connectionString: url, max: 1, options: '-c default_transaction_read_only=on'});
    try {
      const result = await fingerprint(pool, {keepLiterals: args.includes('--keep-literals'), migrationHistory: !args.includes('--no-migration-history')});
      writeOutput(out, result, 'production-readonly');
      if (result.privilegeEvidence && result.privilegeEvidence.verifiedReadOnly !== true) console.warn('WARNING: the connected role is NOT verified read-only (see privilegeEvidence). Stop and use a dedicated read-only account.');
      console.log(`wrote ${out}: ${result.tables.length} tables, ${result.columns.length} columns (schema only; defaults ${result.redactedDefaults ? 'REDACTED' : 'NOT redacted'}); ${result.reviewNotes.definitionsWithLiterals.length} definition(s) contain literals - review before sharing`);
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
    const result = await fingerprint(pool, {keepLiterals: args.includes('--keep-literals'), migrationHistory: false});
    writeOutput(out, result, 'clean-install');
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

module.exports = {fingerprint, redactDefault};

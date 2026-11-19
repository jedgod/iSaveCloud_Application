#!/usr/bin/env node
'use strict';
/**
 * Schema drift report (read-only against the code, destructive only to its own scratch database).
 *
 * Builds a clean scratch database through test/helpers/schema-install.js, then lists tables that API code references in
 * SQL (FROM / JOIN / INTO / UPDATE / TABLE ...) but that a clean install does not create. Heuristic (regex over
 * source), so treat hits as leads to verify, not proof.
 *
 *   node scripts/schema-drift-report.js [--skip file.sql,other.sql]
 *
 * Needs TEST_DATABASE_URL (a server where a scratch database may be created). Never touches the named database itself.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../.env.test')});
const skipArg = process.argv.indexOf('--skip');
const skip = skipArg > -1 ? String(process.argv[skipArg + 1] || '').split(',').filter(Boolean) : [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const SQL_NOISE = new Set(['select', 'lateral', 'unnest', 'generate_series', 'jsonb_array_elements', 'jsonb_each', 'jsonb_each_text', 'jsonb_to_recordset', 'json_each', 'only', 'set', 'values', 'the', 'a', 'an', 'it', 'this', 'that', 'each', 'row', 'rows', 'one', 'time', 'zone', 'dual', 'pg_catalog', 'information_schema', 'public']);

/** Every table some CREATE TABLE statement in the repo (code, scripts, migrations, root migrations/) would create. */
function createdAnywhere() {
  const roots = [path.resolve(__dirname, '../src'), path.resolve(__dirname, '../scripts'), path.resolve(__dirname, '../db'), path.resolve(__dirname, '../prisma/migrations'), path.resolve(__dirname, '../../../migrations'), path.resolve(__dirname, '../../../infrastructure')];
  const names = new Set();
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?/gi;
  const visit = dir => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (/\.(js|cjs|sql|ts|txt)$/.test(entry.name)) {
        for (const match of fs.readFileSync(full, 'utf8').matchAll(re)) names.add(match[1].toLowerCase());
      }
    }
  };
  roots.forEach(visit);
  return names;
}

function referencedTables() {
  const found = new Map();
  const re = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?|REFERENCES)\s+(?:ONLY\s+)?(?:public\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?/g;
  for (const file of walk(path.resolve(__dirname, '../src'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(re)) {
      const name = match[1];
      if (SQL_NOISE.has(name.toLowerCase()) || /^[A-Z_]+$/.test(name)) continue; // SQL keywords / constants
      if (!found.has(name)) found.set(name, new Set());
      found.get(name).add(path.relative(path.resolve(__dirname, '..'), file));
    }
  }
  return found;
}

(async () => {
  const {createScratchDatabase} = require('../test/helpers/scratch-db');
  const scratch = await createScratchDatabase('isavecloud_drift_report_test');
  const {Pool} = require('pg');
  const pool = new Pool({connectionString: scratch.url, max: 2});
  let appPool;
  try {
    const {installSchema} = require('../test/helpers/schema-install');
    const installed = await installSchema(pool, {skip});
    appPool = installed.appPool;
    const tables = new Set((await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`)).rows.map(r => r.table_name.toLowerCase()));
    const created = createdAnywhere();
    const missing = [];
    const lazy = [];
    for (const [name, files] of referencedTables()) {
      if (tables.has(name.toLowerCase())) continue;
      (created.has(name.toLowerCase()) ? lazy : missing).push([name, [...files]]);
    }
    console.log(`clean install ok: ${installed.prisma.length} prisma migrations, ${installed.migrations.length} db migrations, ${tables.size} tables`);
    console.log(`created lazily by route code (not by install): ${lazy.length}  [${lazy.map(x => x[0]).sort().join(', ')}]`);
    console.log(`
referenced by code but created by NO CREATE TABLE anywhere in the repo: ${missing.length}`);
    for (const [name, files] of missing.sort()) console.log(`  ${name}  <- ${files.slice(0, 3).join(', ')}${files.length > 3 ? ', ...' : ''}`);
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    await pool.end();
    await scratch.drop();
    console.log('scratch database dropped');
  }
})().catch(error => {
  console.error('FAILED:', error.message);
  process.exit(1);
});

#!/usr/bin/env node
'use strict';
/**
 * Compare two schema fingerprints (see schema-fingerprint.js). Pure file comparison: no database access.
 *
 *   node scripts/schema-diff.js <expected.json> <actual.json> [--json] [--repo-migrations <dir>]
 *
 *   --repo-migrations <dir>  also compare the actual database's migration history (names from _prisma_migrations, if the
 *                            fingerprint captured it) against the migration folders in <dir> (apps/api/prisma/migrations).
 *
 * "expected" is normally the clean-install fingerprint of this repo; "actual" is the production export.
 * Differences are classified by what they mean for the migrations:
 *   missing_in_actual  : the repo expects it, production lacks it   -> a migration must add it (check it is additive)
 *   extra_in_actual    : production has it, a clean install does not -> unmanaged drift; decide: adopt into a migration or ignore
 *   changed            : same object, different definition (type/nullability/default/definition) -> must be reconciled by hand
 * Exit code 0 when identical, 1 when differences exist.
 */
const fs = require('fs');

function load(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function normalizeDefault(value) {
  return value == null ? null : String(value).replace(/\s+/g, ' ').trim();
}

function indexByKey(list, keyFn, valueFn) {
  const map = new Map();
  for (const item of list) map.set(keyFn(item), valueFn(item));
  return map;
}

function compareMaps(label, expected, actual, differences) {
  for (const [key, value] of expected) {
    if (!actual.has(key)) differences.push({kind: 'missing_in_actual', object: label, key});
    else if (JSON.stringify(value) !== JSON.stringify(actual.get(key))) {
      differences.push({kind: 'changed', object: label, key, expected: value, actual: actual.get(key)});
    }
  }
  for (const key of actual.keys()) {
    if (!expected.has(key)) differences.push({kind: 'extra_in_actual', object: label, key});
  }
}

function diff(expected, actual) {
  const differences = [];
  compareMaps('table', indexByKey(expected.tables, t => t.name, t => t.kind), indexByKey(actual.tables, t => t.name, t => t.kind), differences);
  const col = c => ({type: c.data_type, udt: c.udt_name, nullable: c.is_nullable, default: normalizeDefault(c.column_default), len: c.character_maximum_length});
  compareMaps('column', indexByKey(expected.columns, c => `${c.table_name}.${c.column_name}`, col), indexByKey(actual.columns, c => `${c.table_name}.${c.column_name}`, col), differences);
  const def = x => x.definition.replace(/\s+/g, ' ').trim();
  compareMaps('constraint', indexByKey(expected.constraints, c => `${c.table_name}:${c.name}`, def), indexByKey(actual.constraints, c => `${c.table_name}:${c.name}`, def), differences);
  compareMaps('index', indexByKey(expected.indexes, i => `${i.table_name}:${i.name}`, def), indexByKey(actual.indexes, i => `${i.table_name}:${i.name}`, def), differences);
  compareMaps('trigger', indexByKey(expected.triggers, t => `${t.table_name}:${t.name}`, def), indexByKey(actual.triggers, t => `${t.table_name}:${t.name}`, def), differences);
  compareMaps('enum', indexByKey(expected.enums, e => e.name, e => e.labels.join(',')), indexByKey(actual.enums, e => e.name, e => e.labels.join(',')), differences);
  return differences;
}

/** Compare recorded migration names with the repo's migration folders. */
function diffMigrationHistory(actual, dir) {
  if (!Array.isArray(actual.migrationHistory)) return {skipped: 'the fingerprint has no migration history (table absent, or --no-migration-history)'};
  const repo = fs.readdirSync(dir).filter(d => fs.statSync(require('path').join(dir, d)).isDirectory()).sort();
  const applied = new Map(actual.migrationHistory.map(m => [m.name, m]));
  return {
    inRepoNotApplied: repo.filter(n => !applied.has(n)),
    appliedNotInRepo: [...applied.keys()].filter(n => !repo.includes(n)),
    unfinishedOrRolledBack: actual.migrationHistory.filter(m => !m.finished || m.rolledBack).map(m => m.name),
  };
}

function main() {
  const [expectedFile, actualFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  if (!expectedFile || !actualFile) {
    console.error('usage: schema-diff.js <expected.json> <actual.json> [--json]');
    process.exit(2);
  }
  // Either file may be a legacy fingerprint or a v8.3 contract file; both are reduced to the same literal-free shape.
  const {canonicalize} = require('./fingerprint-contract');
  const expected = canonicalize(load(expectedFile));
  const actual = canonicalize(load(actualFile));
  const differences = diff(expected, actual);
  const repoDirIndex = process.argv.indexOf('--repo-migrations');
  const history = repoDirIndex > -1 ? diffMigrationHistory(actual, process.argv[repoDirIndex + 1]) : null;
  if (expected.redactedDefaults !== actual.redactedDefaults) console.warn('WARNING: one fingerprint has redacted defaults and the other does not; default values will differ for that reason alone.');
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({differences, migrationHistory: history}, null, 2));
  } else if (!differences.length) {
    console.log('schemas are identical');
  } else {
    const byKind = {};
    for (const d of differences) (byKind[d.kind] ||= []).push(d);
    for (const kind of ['missing_in_actual', 'changed', 'extra_in_actual']) {
      const list = byKind[kind] || [];
      console.log(`\n== ${kind} (${list.length}) ==`);
      for (const d of list) {
        console.log(`  [${d.object}] ${d.key}${d.kind === 'changed' ? `\n      expected: ${JSON.stringify(d.expected)}\n      actual:   ${JSON.stringify(d.actual)}` : ''}`);
      }
    }
  }
  if (history && !process.argv.includes('--json')) {
    console.log('\n== migration history vs repo ==');
    if (history.skipped) console.log(`  skipped: ${history.skipped}`);
    else {
      console.log(`  in repo, not applied: ${history.inRepoNotApplied.join(', ') || 'none'}`);
      console.log(`  applied, not in repo: ${history.appliedNotInRepo.join(', ') || 'none'}`);
      console.log(`  unfinished / rolled back: ${history.unfinishedOrRolledBack.join(', ') || 'none'}`);
    }
  }
  process.exit(differences.length ? 1 : 0);
}

if (require.main === module) main();
module.exports = {diff};

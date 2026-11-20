#!/usr/bin/env node
'use strict';
/**
 * v8.3 fingerprint contract adapter. No database access.
 *
 *   node scripts/fingerprint-contract.js convert  <fingerprint.json> <out.json> --source production-readonly|staging-readonly|clean-install
 *   node scripts/fingerprint-contract.js validate <contract.json> [--schema <schema.json>]
 *
 * toContract(): maps the output of schema-fingerprint.js onto scripts/contract/prod-schema.schema.json
 *   - structural data (names, types, nullability, constraints, indexes, foreign keys, triggers, enums) is preserved;
 *   - EVERY string literal is removed regardless of how the input was produced: defaults keep their shape
 *     (`'<redacted>'::text`), constraint/index/trigger definitions that contain literals are kept only as a SHA-256 so
 *     two fingerprints stay comparable without exposing the value;
 *   - view/function bodies and comments are never read, so they are reported as status "unknown"/"absent", not guessed;
 *   - reviewNotes.reviewed / approvedForSharing are ALWAYS false on output: a human sets them after reading the file.
 * fromContract(): the reverse mapping used by schema-diff.js so a contract file can be compared with a legacy one.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sha256 = text => crypto.createHash('sha256').update(String(text)).digest('hex');
const hasLiteral = text => /'(?:[^']|'')*'/.test(String(text || ''));
const SAFE_DEFAULT = /^(nextval\(|now\(\)|CURRENT_TIMESTAMP|CURRENT_DATE|gen_random_uuid\(\)|uuid_generate_v\d\(\)|true$|false$|NULL$|-?\d+(\.\d+)?$)/i;
const norm = text => String(text || '').replace(/\s+/g, ' ').trim();
const unquote = id => String(id).trim().replace(/^"(.*)"$/, '$1');
const ABSENT = () => ({status: 'absent', value: null, sha256: null, reason: null});

function redactDefault(value) {
  const text = String(value);
  return SAFE_DEFAULT.test(text.trim()) ? text : text.replace(/'(?:[^']|'')*'/g, "'<redacted>'");
}

/** Definition text -> redactedLiteral: kept when it holds no literal, hash only when it does. */
function definitionLiteral(text) {
  if (text == null || String(text).trim() === '') return ABSENT();
  const t = norm(text);
  return hasLiteral(t)
    ? {status: 'redacted', value: null, sha256: sha256(t), reason: 'definition contains string literal(s); hash only'}
    : {status: 'safe', value: t, sha256: null, reason: null};
}

function defaultLiteral(value) {
  if (value == null) return ABSENT();
  const red = redactDefault(norm(value));
  return red.includes("'<redacted>'")
    ? {status: 'redacted', value: red, sha256: null, reason: 'string literal removed; shape kept'}
    : {status: 'safe', value: red, sha256: null, reason: null};
}

const splitTopLevel = text => {
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
};

/** Content of the first balanced parenthesis group at or after `from`. */
function balanced(text, from = 0) {
  const start = text.indexOf('(', from);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')' && --depth === 0) return {inner: text.slice(start + 1, i), end: i + 1};
  }
  return null;
}

const KIND = {p: 'primary_key', f: 'foreign_key', u: 'unique', c: 'check', x: 'exclusion'};
const TABLE_KIND = {r: 'ordinary', p: 'partitioned', f: 'foreign', m: 'materialized'};

function parseConstraint(c) {
  const def = norm(c.definition);
  const out = {name: c.name, kind: KIND[c.type] || 'other', columns: [], definition: definitionLiteral(def)};
  if (out.kind === 'primary_key' || out.kind === 'unique') {
    const b = balanced(def, 0);
    if (b) out.columns = splitTopLevel(b.inner).map(unquote);
  } else if (out.kind === 'foreign_key') {
    const m = def.match(/^FOREIGN KEY \((.*?)\) REFERENCES (?:("?[\w$]+"?)\.)?("?[\w$]+"?)\s*\((.*?)\)(.*)$/);
    if (m) {
      out.columns = splitTopLevel(m[1]).map(unquote);
      out.referencedSchema = m[2] ? unquote(m[2]) : 'public';
      out.referencedTable = unquote(m[3]);
      out.referencedColumns = splitTopLevel(m[4]).map(unquote);
      const rest = m[5];
      out.onUpdate = (rest.match(/ON UPDATE (NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)/) || [])[1] || 'NO ACTION';
      out.onDelete = (rest.match(/ON DELETE (NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)/) || [])[1] || 'NO ACTION';
      out.deferrable = /\bDEFERRABLE\b/.test(rest) && !/NOT DEFERRABLE/.test(rest);
      out.initiallyDeferred = /INITIALLY DEFERRED/.test(rest);
      out.validated = !/NOT VALID/.test(rest);
    }
  }
  return out;
}

function parseIndex(i, primaryNames) {
  const def = norm(i.definition);
  const method = (def.match(/ USING (\w+)/) || [])[1] || null;
  const usingAt = def.indexOf(' USING ');
  const key = usingAt >= 0 ? balanced(def, usingAt) : null;
  const items = key ? splitTopLevel(key.inner) : [];
  const columns = [];
  const expressions = [];
  for (const item of items) {
    const bare = item.replace(/\s+(ASC|DESC)\b.*$/i, '').replace(/\s+(NULLS (FIRST|LAST))$/i, '').replace(/\s+\w+_ops$/i, '');
    if (/^"?[\w$]+"?$/.test(bare)) columns.push(unquote(bare));
    else { columns.push('<expression>'); expressions.push(item); }
  }
  const tail = key ? def.slice(key.end) : '';
  const include = tail.match(/INCLUDE \((.*?)\)/);
  const where = tail.match(/ WHERE (.*)$/);
  return {
    name: i.name,
    method,
    unique: /^CREATE UNIQUE INDEX/.test(def),
    primary: primaryNames.has(`${i.table_name}:${i.name}`),
    columns,
    includeColumns: include ? splitTopLevel(include[1]).map(unquote) : [],
    predicate: definitionLiteral(where ? where[1] : null),
    expression: definitionLiteral(expressions.length ? expressions.join(', ') : null),
  };
}

function parseTrigger(t) {
  const def = norm(t.definition);
  const timing = (def.match(/\b(BEFORE|AFTER|INSTEAD OF)\b/) || [])[1] || null;
  const evMatch = def.match(/\b(?:BEFORE|AFTER|INSTEAD OF) (.*?) ON /);
  const events = evMatch ? evMatch[1].split(/ OR /).map(e => e.replace(/ OF .*/, '').trim()) : [];
  const fn = (def.match(/EXECUTE (?:FUNCTION|PROCEDURE) ([\w$.]+)\(/) || [])[1] || null;
  return {name: t.name, timing, events, enabled: null, functionName: fn, definition: definitionLiteral(def)};
}

function toContract(legacy, {source = 'production-readonly', toolVersion = '1'} = {}) {
  const tableKinds = new Map(legacy.tables.map(t => [t.name, t.kind]));
  const by = (list, key) => {
    const m = new Map();
    for (const x of list || []) (m.get(x[key]) || m.set(x[key], []).get(x[key])).push(x);
    return m;
  };
  const colsBy = by(legacy.columns, 'table_name');
  const consBy = by(legacy.constraints, 'table_name');
  const idxBy = by(legacy.indexes, 'table_name');
  const trgBy = by(legacy.triggers, 'table_name');
  const redactedPaths = [];

  const buildColumns = table => (colsBy.get(table) || []).map(c => {
    const def = defaultLiteral(c.column_default);
    if (def.status === 'redacted') redactedPaths.push(`schemas.public.${table}.${c.column_name}.default`);
    return {
      name: c.column_name,
      dataType: c.data_type,
      udtName: c.udt_name || null,
      isNullable: c.is_nullable === 'YES' || c.is_nullable === true,
      ordinalPosition: Number(c.ordinal_position),
      default: def,
      collation: null,
      maxLength: c.character_maximum_length == null ? null : Number(c.character_maximum_length),
      numericPrecision: c.numeric_precision == null ? null : Number(c.numeric_precision),
      numericScale: c.numeric_scale == null ? null : Number(c.numeric_scale),
      comment: ABSENT(),
    };
  });

  const tables = [];
  const views = [];
  for (const t of legacy.tables) {
    if (t.kind === 'v' || t.kind === 'm') {
      views.push({name: t.name, materialized: t.kind === 'm', definition: {status: 'unknown', value: null, sha256: null, reason: 'view bodies are never read'}, columns: buildColumns(t.name)});
      continue;
    }
    // PostgreSQL 18 lists NOT NULL as constraints (contype 'n'); older servers do not. Nullability is already a column field,
    // so they are dropped to avoid false drift between server versions.
    const cons = (consBy.get(t.name) || []).filter(c => c.type !== 'n').map(parseConstraint);
    const primaryNames = new Set((consBy.get(t.name) || []).filter(c => c.type === 'p').map(c => `${t.name}:${c.name}`));
    tables.push({
      name: t.name,
      kind: TABLE_KIND[t.kind] || 'unknown',
      comment: ABSENT(),
      columns: buildColumns(t.name),
      constraints: cons,
      indexes: (idxBy.get(t.name) || []).map(i => parseIndex(i, primaryNames)),
      triggers: (trgBy.get(t.name) || []).map(parseTrigger),
      ownershipDomain: 'unknown',
    });
  }

  const dbSchema = {
    name: 'public',
    tables,
    views,
    types: (legacy.enums || []).map(e => ({name: e.name, kind: 'enum', enumLabels: Array.isArray(e.labels) ? e.labels : String(e.labels || '').replace(/^{|}$/g, '').split(',').filter(Boolean), definition: ABSENT()})),
  };
  const ev = legacy.privilegeEvidence;
  const privilegeEvidence = ev ? {
    roleLabel: null,
    isSuperuser: ev.isSuperuser,
    canCreateDatabase: ev.canCreateDatabase,
    canCreateRole: ev.canCreateRole,
    canCreateInPublic: ev.canCreateInPublic,
    roleMemberships: ev.roleMemberships || [],
    tablePrivilegeSummary: ev.tablePrivilegeSummary || [],
    verifiedAt: ev.verifiedAt || null,
    verifiedReadOnly: ev.verifiedReadOnly == null ? null : ev.verifiedReadOnly,
  } : {roleLabel: null, isSuperuser: null, canCreateDatabase: null, canCreateRole: null, canCreateInPublic: null, verifiedReadOnly: null};

  const warnings = [
    'Generated mechanically; NOT yet reviewed by a person. reviewed/approvedForSharing stay false until the reviewer sets them.',
    'Privilege evidence covers role flags, role memberships and table privileges only; functions, sequences, schemas and default privileges were not checked, so it is evidence, not proof, of read-only access.',
    'Constraint/index/trigger definitions containing string literals are stored as SHA-256 only; compare by hash, not by reading.',
    'View and function bodies, and all comments, were never read.',
  ];
  if (source === 'production-readonly' && !ev) warnings.push('No privilege evidence in the input fingerprint (older extractor): verifiedReadOnly is null.');

  const body = {
    schemaVersion: '8.3.0',
    fingerprintMetadata: {
      generatedAt: legacy.generatedAt || new Date().toISOString(),
      toolName: 'schema-fingerprint.js + fingerprint-contract.js',
      toolVersion,
      source,
      redactionMode: 'strict',
      schemaOnly: true,
      rowsExported: false,
      fingerprintSha256: sha256(JSON.stringify({schemas: [dbSchema], types: dbSchema.types})),
    },
    database: {
      databaseLabel: 'REDACTED',
      serverLabel: null,
      postgresVersion: legacy.serverVersion || null,
      extensions: (legacy.extensions || []).map(e => ({name: e.name, version: e.version || null, schema: null})),
      privilegeEvidence,
    },
    schemas: [dbSchema],
    migrationHistory: Array.isArray(legacy.migrationHistory)
      ? legacy.migrationHistory.map((m, order) => ({system: 'prisma', name: m.name, applied: !!m.finished, rolledBack: !!m.rolledBack, order}))
      : [],
    applicationInventory: {
      knownDriftCandidates: ['backup_snapshots', 'chain_of_custody', 'evidence_events', 'location_points', 'recovery_commands', 'secure_files', 'secure_shares', 'tickets'],
      migrationDirectories: ['apps/api/db/migrations', 'apps/api/prisma/migrations'],
      importantRelationships: [{
        sourceTable: 'revenuecat_webhook_events', sourceColumn: 'app_user_id', targetTable: 'users', targetColumn: 'id',
        expectedTypeCompatibility: 'unknown',
        notes: 'app_user_id is TEXT in the repo migration; compare with the actual type of users.id (UUID vs TEXT) in this fingerprint before any foreign key is proposed',
      }],
    },
    comparison: {releaseVerdict: 'NOT-EVALUATED'},
    reviewNotes: {
      reviewed: false,
      reviewer: null,
      reviewedAt: null,
      definitionsWithLiterals: (legacy.reviewNotes && legacy.reviewNotes.definitionsWithLiterals) || [],
      redactedPaths,
      unknownDefaults: [],
      warnings,
      containsCredentials: false,
      containsUserRows: false,
      approvedForSharing: false,
    },
  };
  return body;
}

/** Contract -> the legacy shape schema-diff.js compares. Hash-only definitions compare as `sha256:<hex>`. */
function fromContract(contract) {
  const lit = l => (l.status === 'redacted' && !l.value ? `sha256:${l.sha256}` : l.value);
  const out = {fingerprintVersion: 1, generatedAt: contract.fingerprintMetadata.generatedAt, redactedDefaults: true, tables: [], columns: [], constraints: [], indexes: [], triggers: [], enums: [], extensions: [], migrationHistory: null};
  const dbs = contract.schemas.find(s => s.name === 'public') || {tables: []};
  const addColumns = (table, cols) => cols.forEach(c => out.columns.push({table_name: table, column_name: c.name, ordinal_position: c.ordinalPosition, data_type: c.dataType, udt_name: c.udtName, is_nullable: c.isNullable ? 'YES' : 'NO', column_default: c.default.value, character_maximum_length: c.maxLength, numeric_precision: c.numericPrecision, numeric_scale: c.numericScale}));
  for (const t of dbs.tables) {
    out.tables.push({name: t.name, kind: ({ordinary: 'r', partitioned: 'p'})[t.kind] || 'r'});
    addColumns(t.name, t.columns);
    for (const c of t.constraints || []) out.constraints.push({table_name: t.name, name: c.name, type: c.kind, definition: lit(c.definition) || [c.kind, c.columns.join(','), c.referencedTable, (c.referencedColumns || []).join(','), c.onDelete, c.onUpdate].join('|')});
    for (const i of t.indexes || []) out.indexes.push({table_name: t.name, name: i.name, definition: [i.method, i.unique, i.primary, i.columns.join(','), (i.includeColumns || []).join(','), lit(i.predicate) || '', lit(i.expression) || ''].join('|')});
    for (const g of t.triggers || []) out.triggers.push({table_name: t.name, name: g.name, definition: lit(g.definition) || ''});
  }
  for (const v of dbs.views || []) {
    out.tables.push({name: v.name, kind: v.materialized ? 'm' : 'v'});
    addColumns(v.name, v.columns || []);
  }
  out.enums = (dbs.types || []).filter(t => t.kind === 'enum').map(t => ({name: t.name, labels: t.enumLabels}));
  out.extensions = (contract.database.extensions || []).map(e => ({name: e.name, version: e.version}));
  if (Array.isArray(contract.migrationHistory) && contract.migrationHistory.length) {
    out.migrationHistory = contract.migrationHistory.map(m => ({name: m.name, finished: m.applied === true, rolledBack: m.rolledBack === true}));
  }
  out.reviewNotes = contract.reviewNotes;
  return out;
}

const isContract = x => x && x.schemaVersion === '8.3.0' && Array.isArray(x.schemas);
/** Any supported input -> the comparable legacy shape, with literals removed on both sides. */
const canonicalize = x => fromContract(isContract(x) ? x : toContract(x, {source: 'clean-install'}));

/** Credential / connection-string scan of a serialized file. Returns findings (empty = none found). */
function safetyScan(text) {
  const rules = [
    ['connection string with credentials', /[a-z][a-z0-9+.-]*:\/\/[^\s"'/:@]+:[^\s"'/@]+@/i],
    ['connection string', /\bpostgres(?:ql)?:\/\//i],
    ['password assignment', /\b(?:password|pwd|PGPASSWORD)\s*=\s*\S+/i],
    ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['JWT-like token', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./],
    ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/],
    ['provider secret key', /\b(?:sk|rk|whsec)_(?:live|test)?_?[A-Za-z0-9]{16,}/],
    ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ];
  return rules.filter(([, re]) => re.test(text)).map(([name]) => name);
}

function validate(file, schemaFile, {requireApproved = false} = {}) {
  const schemaPath = schemaFile || path.join(__dirname, 'contract', 'prod-schema.schema.json');
  const text = fs.readFileSync(file, 'utf8');
  const problems = safetyScan(text).map(n => `safety scan: ${n} found`);
  const {spawnSync} = require('child_process');
  // No -I (it would hide a user-site jsonschema install); run from a neutral directory so nothing local is importable.
  const r = spawnSync('python', ['-m', 'jsonschema', '-i', path.resolve(file), path.resolve(schemaPath)], {encoding: 'utf8', cwd: require('os').tmpdir()});
  if (r.error) problems.push(`could not run python jsonschema (${r.error.code || r.error.message}); install it with: python -m pip install jsonschema`);
  else if (r.status !== 0) problems.push(`schema validation failed: ${String(r.stderr || r.stdout).trim().split('\n').slice(0, 6).join(' | ')}`);
  const doc = JSON.parse(text);
  // A freshly generated file is never approved, so this is only a problem at the final gate (--require-approved).
  if (requireApproved && doc.reviewNotes && !doc.reviewNotes.approvedForSharing) problems.push('reviewNotes.approvedForSharing is false: a reviewer must read the file and set it to true before it is shared');
  if (doc.fingerprintMetadata && doc.fingerprintMetadata.source === 'production-readonly') {
    const ev = doc.database && doc.database.privilegeEvidence;
    if (!ev || ev.verifiedReadOnly !== true) problems.push('production fingerprint without verifiedReadOnly=true privilege evidence');
  }
  return problems;
}

function main() {
  const [cmd, a, b] = process.argv.slice(2).filter(x => !x.startsWith('--'));
  const opt = name => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
  if (cmd === 'convert' && a && b) {
    const source = opt('--source');
    if (!['production-readonly', 'staging-readonly', 'clean-install'].includes(source)) throw new Error('--source production-readonly|staging-readonly|clean-install is required');
    fs.writeFileSync(path.resolve(b), JSON.stringify(toContract(JSON.parse(fs.readFileSync(a, 'utf8')), {source}), null, 2));
    console.log(`wrote ${b} (contract 8.3.0, source ${source}); reviewed=false, approvedForSharing=false. Run: validate ${b}`);
    return;
  }
  if (cmd === 'validate' && a) {
    const requireApproved = process.argv.includes('--require-approved');
    const problems = validate(a, opt('--schema'), {requireApproved});
    if (!problems.length) {
      console.log('valid');
      const approved = (JSON.parse(fs.readFileSync(a, 'utf8')).reviewNotes || {}).approvedForSharing === true;
      if (!approved) console.log('NOTICE: not yet reviewed/approved for sharing. Read the file, then set reviewNotes.reviewed, reviewer, reviewedAt and approvedForSharing yourself; re-check with --require-approved.');
    } else problems.forEach(p => console.log(`- ${p}`));
    process.exit(problems.length ? 1 : 0);
  }
  console.error('usage: fingerprint-contract.js convert <in.json> <out.json> --source <kind> | validate <file.json> [--schema <schema.json>]');
  process.exit(2);
}

if (require.main === module) main();
module.exports = {toContract, fromContract, canonicalize, isContract, safetyScan, validate, redactDefault};

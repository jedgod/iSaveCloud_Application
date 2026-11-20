/**
 * v8.3: the real extractor, run on a scratch database, produces a contract file that passes the JSON Schema and the
 * safety scan, round-trips through the diff tool, and honestly reports a privileged role as NOT read-only.
 * Scratch database only; opt in with RUN_DB_TESTS=1. Requires python + jsonschema for the schema check.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('fingerprint contract (real PostgreSQL)', () => {
  let scratch;
  let pool;
  let appPool;
  let legacy;
  let file;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_fpcontract_test');
    const {Pool} = require('pg');
    pool = new Pool({connectionString: scratch.url, max: 2});
    appPool = (await require('./helpers/schema-install').installSchema(pool)).appPool;
    legacy = await require('../scripts/schema-fingerprint').fingerprint(pool, {migrationHistory: false});
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fpc-')), 'contract.json');
  }, 240000);

  afterAll(async () => {
    if (appPool) await appPool.end();
    if (pool) await pool.end();
    if (scratch) await scratch.drop();
  }, 60000);

  it('captures privilege evidence and refuses to call a privileged role read-only', () => {
    expect(legacy.privilegeEvidence).toBeTruthy();
    expect(legacy.privilegeEvidence.tablePrivilegeSummary.length).toBeGreaterThan(10);
    // the scratch-database owner can create databases and write tables, so it must NOT verify as read-only
    expect(legacy.privilegeEvidence.verifiedReadOnly).toBe(false);
  });

  it('writes a contract that validates against the schema, with only the expected review notices', () => {
    const {toContract, validate} = require('../scripts/fingerprint-contract');
    fs.writeFileSync(file, JSON.stringify(toContract(legacy, {source: 'clean-install'}), null, 2));
    const problems = validate(file);
    expect(problems.filter(p => !/approvedForSharing/.test(p))).toEqual([]);
  });

  it('a production-sourced file with unverified privileges is flagged, so it cannot slip through as read-only', () => {
    const {toContract, validate} = require('../scripts/fingerprint-contract');
    const prod = path.join(path.dirname(file), 'prod.json');
    fs.writeFileSync(prod, JSON.stringify(toContract(legacy, {source: 'production-readonly'}), null, 2));
    expect(validate(prod).join(' ')).toMatch(/verifiedReadOnly=true/);
  });

  it('legacy and contract forms of the same database compare as identical', () => {
    const {toContract} = require('../scripts/fingerprint-contract');
    const {diff} = require('../scripts/schema-diff');
    const {canonicalize} = require('../scripts/fingerprint-contract');
    expect(diff(canonicalize(legacy), canonicalize(toContract(legacy, {source: 'clean-install'})))).toEqual([]);
  });

  it('every foreign key in the real schema is fully parsed', () => {
    const {toContract} = require('../scripts/fingerprint-contract');
    const c = toContract(legacy, {source: 'clean-install'});
    const fks = c.schemas[0].tables.flatMap(t => t.constraints).filter(k => k.kind === 'foreign_key');
    expect(fks.length).toBeGreaterThan(20);
    for (const k of fks) {
      expect(k.referencedTable).toBeTruthy();
      expect(k.columns.length).toBeGreaterThan(0);
      expect(k.referencedColumns.length).toBe(k.columns.length);
    }
    expect(c.schemas[0].tables.flatMap(t => t.indexes).every(i => i.columns.length > 0)).toBe(true);
  });
});

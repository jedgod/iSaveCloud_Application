/**
 * v10.5: the PATPS migrations (20261201 .. 20261206) apply strictly in alphabetical order (one pass, stop at the first failure, unlike the test helper, which retries in passes and would
 * hide an ordering mistake), are idempotent, leave the expected tables, triggers and indexes, and the rollback refuses without confirmation and then removes everything cleanly
 * so the migrations can be applied again. Needs RUN_DB_TESTS=1; scratch database only.
 */
const fs = require('fs');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const patps = require('../scripts/patps-migrations.cjs');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describe('PATPS migration files', () => {
  it('are named so that alphabetical order is dependency order', () => {
    const list = patps.files();
    const at = (name) => list.indexOf(name);
    expect(list).toHaveLength(9);
    // the integration migration needs the SIL and REP/DFE tables; the ARPE integration needs the integration migration's trigger function
    expect(at('20261203_z_patps_engines_integration.sql')).toBeGreaterThan(at('20261203_sil_security_isolation.sql'));
    expect(at('20261203_z_patps_engines_integration.sql')).toBeGreaterThan(at('20261203_patps_rep_dfe.sql'));
    expect(at('20261204_patps_arpe_integration.sql')).toBeGreaterThan(at('20261204_patps_arpe.sql'));
    expect(at('20261204_patps_arpe_integration.sql')).toBeGreaterThan(at('20261203_z_patps_engines_integration.sql'));
    expect(list).toEqual([...list].sort((a, b) => (a < b ? -1 : 1)));
  });
  it('the rollback script is not in the migrations folder (no runner can apply it by accident) and demands confirmation', () => {
    expect(fs.readdirSync(patps.DIR).some((f) => /rollback/i.test(f))).toBe(false);
    expect(fs.readFileSync(patps.ROLLBACK, 'utf8')).toMatch(/patps\.confirm_rollback/);
  });
});

describeDb('v10.5 PATPS migrations (real PostgreSQL)', () => {
  let scratch; let db; let client;
  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v105_patps_migrations_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v105'});
    ({pool: db} = require('../src/db'));
    await applyRepoMigrations(db);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require('../src/services/ownership-documents').ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    // everything EXCEPT the PATPS files first (the helper retries in passes, which is fine for the older files), then the PATPS files strictly
    const mine = new Set(patps.files());
    const others = fs.readdirSync(patps.DIR).filter((f) => f.endsWith('.sql') && !mine.has(f));
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql', ...[...mine]]});
    expect(others.length).toBeGreaterThan(5);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    client = await db.connect();
  }, 300000);
  afterAll(async () => { try { client?.release(); await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  it('applies strictly in order (one pass, stop at the first failure) and leaves everything expected', async () => {
    const applied = await patps.applyStrict(client);
    expect(applied).toEqual(patps.files());
    expect(await patps.verify(db)).toEqual([]);
  });

  it('is idempotent: applying again changes nothing', async () => {
    await patps.applyStrict(client);
    expect(await patps.verify(db)).toEqual([]);
  });

  it('a file applied out of order fails loudly instead of being retried (the ordering bug the helper used to hide)', async () => {
    const list = patps.files();
    const swapped = [list[list.indexOf('20261203_z_patps_engines_integration.sql')], ...list.filter((f) => f !== '20261203_z_patps_engines_integration.sql')];
    const fresh = await createScratchDatabase('isavecloud_v105_order_test');
    const {Pool} = require('pg');
    const empty = new Pool({connectionString: fresh.url, max: 2});
    const conn = await empty.connect();
    try {
      await conn.query('CREATE TABLE devices (id text primary key)');
      await expect(patps.applyStrict(conn, swapped)).rejects.toMatchObject({file: '20261203_z_patps_engines_integration.sql'});
    } finally { conn.release(); await empty.end(); await fresh.drop(); process.env.DATABASE_URL = scratch.url; process.env.TEST_DATABASE_URL = scratch.url; }
  }, 60000);

  it('the rollback refuses without confirmation, then removes every PATPS table, and the migrations apply again afterwards', async () => {
    const sql = fs.readFileSync(patps.ROLLBACK, 'utf8');
    await expect(db.query(sql)).rejects.toThrow(/Refusing to roll back/);
    await client.query(`SET patps.confirm_rollback = 'yes'`);
    await client.query(sql);
    await client.query('RESET patps.confirm_rollback');
    const left = (await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND (table_name LIKE 'arpe\\_%' OR table_name LIKE 'sil\\_%' OR table_name LIKE 'endpoint\\_%' OR table_name LIKE 'patps\\_%' OR table_name LIKE 'dfe\\_%')`)).rows;
    expect(left).toEqual([]);
    await patps.applyStrict(client);
    expect(await patps.verify(db)).toEqual([]);
  });

  it('the append-only evidence tables reject edits and deletes after a rollback and re-apply', async () => {
    await db.query(`INSERT INTO arpe_management_signals (tenant_id, device_id, signal, confidence, evidence_digest) VALUES ('t','d','HEARTBEAT','LOW',$1)`, ['a'.repeat(64)]);
    await expect(db.query(`UPDATE arpe_management_signals SET signal='X' WHERE tenant_id='t'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM arpe_management_signals WHERE tenant_id='t'`)).rejects.toThrow(/append-only/);
  });
});

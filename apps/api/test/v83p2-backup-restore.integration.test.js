/**
 * v8.3 backup/restore rehearsal on disposable PostgreSQL: populate, pg_dump (custom format), restore into a SECOND scratch
 * database, then prove row counts, schema fingerprint, constraints and v8.3 security state survive. Opt in with RUN_DB_TESTS=1.
 * Needs pg_dump/pg_restore (PG_BIN env, or the newest C:\Program Files\PostgreSQL\<n>\bin). Never touches isavecloud_test.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {spawnSync} = require('child_process');
const {Pool} = require('pg');
const {createScratchDatabase} = require('./helpers/scratch-db');
const {canonicalize} = require('../scripts/fingerprint-contract');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

function pgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const root = 'C:/Program Files/PostgreSQL';
  if (!fs.existsSync(root)) return '';
  const v = fs.readdirSync(root).filter(d => /^\d+$/.test(d)).sort((a, b) => b - a)[0];
  return v ? path.join(root, v, 'bin') : '';
}
const BIN = pgBin();
const tool = name => path.join(BIN, process.platform === 'win32' ? `${name}.exe` : name);
const haveTools = BIN && fs.existsSync(tool('pg_dump')) && fs.existsSync(tool('pg_restore'));
const maybe = runDb && haveTools ? describe : describe.skip;

function pgEnv(url) { // credentials via environment, never on the command line
  const u = new URL(url);
  return {...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1)};
}

maybe('v8.3 backup and restore rehearsal (real PostgreSQL, disposable)', () => {
  let src;
  let dst;
  let srcPool;
  let dstPool;
  let dumpFile;
  const timing = {};

  beforeAll(async () => {
    const adminUrl = process.env.TEST_DATABASE_URL;
    src = await createScratchDatabase('isavecloud_v83p2_backup_src_test');
    srcPool = new Pool({connectionString: src.url, max: 2});
    await require('./helpers/schema-install').installSchema(srcPool);
    process.env.TEST_DATABASE_URL = adminUrl; // createScratchDatabase repoints it; restore the admin URL for the second database
    dst = await createScratchDatabase('isavecloud_v83p2_backup_dst_test');
    dstPool = new Pool({connectionString: dst.url, max: 2});
    dumpFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bk-')), 'backup.dump');
  }, 240000);

  afterAll(async () => {
    if (srcPool) await srcPool.end();
    if (dstPool) await dstPool.end();
    if (src) await src.drop();
    if (dst) await dst.drop();
    if (dumpFile) fs.rmSync(path.dirname(dumpFile), {recursive: true, force: true});
  }, 120000);

  const state = {};
  it('populates v8.3 security state in the source', async () => {
    const uid = crypto.randomUUID();
    const dev = crypto.randomUUID();
    const sid = crypto.randomUUID();
    await srcPool.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'B',TRUE,'USER','pro','pro','active',25,20,TRUE)`, [uid, `b-${uid.slice(0, 8)}@example.com`]);
    await srcPool.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,client_kind) VALUES($1,$2,'x',$3,$4,NOW(),'mobile')`, [sid, uid, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    await srcPool.query(`INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,'d','PHONE','verified','{}'::jsonb,NOW())`, [dev, uid]);
    await srcPool.query(`INSERT INTO device_keys (id,device_id,user_id,public_key) VALUES ($1,$2,$3,'AAAA')`, [crypto.randomUUID(), dev, uid]);
    state.jti = crypto.randomUUID();
    await srcPool.query(`INSERT INTO revoked_tokens (jti,user_id,expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`, [state.jti, uid]);
    Object.assign(state, {uid, dev, sid});
  });

  it('pg_dump (custom format) and pg_restore into a second database both exit 0', () => {
    let t = Date.now();
    const d = spawnSync(tool('pg_dump'), ['-Fc', '--no-owner', '--no-privileges', '-f', dumpFile], {env: pgEnv(src.url), encoding: 'utf8'});
    expect(d.stderr).toBe('');
    expect(d.status).toBe(0);
    timing.dumpMs = Date.now() - t;
    t = Date.now();
    const r = spawnSync(tool('pg_restore'), ['--no-owner', '--no-privileges', '--exit-on-error', '-d', dst.name, dumpFile], {env: pgEnv(dst.url), encoding: 'utf8'});
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    timing.restoreMs = Date.now() - t;
  }, 240000);

  it('every table has the same row count after restore', async () => {
    const tables = (await srcPool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1`)).rows.map(r => r.tablename);
    expect(tables.length).toBeGreaterThan(50);
    for (const t of tables) {
      const a = (await srcPool.query(`SELECT count(*)::int c FROM "${t}"`)).rows[0].c;
      const b = (await dstPool.query(`SELECT count(*)::int c FROM "${t}"`)).rows[0].c;
      if (a !== b) throw new Error(`row count differs for ${t}: ${a} vs ${b}`);
    }
  }, 120000);

  it('the schema fingerprint of the restored database equals the source (no drift introduced by restore)', async () => {
    const {fingerprint} = require('../scripts/schema-fingerprint');
    const a = canonicalize(await fingerprint(srcPool, {migrationHistory: false}));
    const b = canonicalize(await fingerprint(dstPool, {migrationHistory: false}));
    delete a.generatedAt; delete b.generatedAt;
    // ordinal_position is the physical attribute number: dropped columns leave gaps in the source and a restore renumbers
    // them densely. Column ORDER must still match, so compare each table's names in order and drop only the numbers.
    const order = f => f.columns.slice().sort((x, y) => x.table_name.localeCompare(y.table_name) || x.ordinal_position - y.ordinal_position).map(c => `${c.table_name}.${c.column_name}`);
    expect(order(b)).toEqual(order(a));
    for (const f of [a, b]) for (const c of f.columns) delete c.ordinal_position;
    for (const f of [a, b]) f.columns.sort((x, y) => `${x.table_name}.${x.column_name}`.localeCompare(`${y.table_name}.${y.column_name}`));
    for (const k of Object.keys(a)) {
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
        const sa = new Set((a[k] || []).map(x => JSON.stringify(x)));
        const sb = new Set((b[k] || []).map(x => JSON.stringify(x)));
        console.log('DIFF', k, 'onlySource', [...sa].filter(x => !sb.has(x)).slice(0, 5), 'onlyRestored', [...sb].filter(x => !sa.has(x)).slice(0, 5));
      }
    }
    expect(b).toEqual(a);
  }, 240000);

  it('v8.3 security state survives: revoked jti, active device key, session binding columns, FKs enforced', async () => {
    expect((await dstPool.query('SELECT 1 FROM revoked_tokens WHERE jti=$1', [state.jti])).rowCount).toBe(1);
    expect((await dstPool.query(`SELECT 1 FROM device_keys WHERE device_id=$1 AND status='ACTIVE'`, [state.dev])).rowCount).toBe(1);
    expect((await dstPool.query(`SELECT client_kind FROM auth_sessions WHERE id=$1`, [state.sid])).rows[0].client_kind).toBe('mobile');
    // a second ACTIVE key for the same device is still refused (the partial unique index was restored)
    await expect(dstPool.query(`INSERT INTO device_keys (id,device_id,user_id,public_key) VALUES ($1,$2,$3,'BBBB')`, [crypto.randomUUID(), state.dev, state.uid])).rejects.toThrow();
    // foreign keys exist and match the source (not every v8.3 table has one by design)
    const fk = pool => pool.query(`SELECT count(*)::int c FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace`).then(r => r.rows[0].c);
    const [fa, fb] = [await fk(srcPool), await fk(dstPool)];
    expect(fa).toBeGreaterThan(0);
    expect(fb).toBe(fa);
    console.log(`BACKUP_REPORT dump=${timing.dumpMs}ms restore=${timing.restoreMs}ms size=${fs.statSync(dumpFile).size}B`);
  });
});

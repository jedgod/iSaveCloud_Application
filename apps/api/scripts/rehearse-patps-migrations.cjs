'use strict';
/**
 * Rehearses (and, only when asked, applies) the PATPS migrations 20261201 .. 20261206.
 *
 *   node scripts/rehearse-patps-migrations.cjs rehearse     back up the dev database, restore it into a DISPOSABLE database, then on that copy:
 *                                                           apply strictly in order, verify, apply again (idempotency), roll back (and prove an unconfirmed rollback is refused),
 *                                                           apply again, verify, and check the core tables lost no rows. Nothing touches the dev database.
 *   node scripts/rehearse-patps-migrations.cjs apply-dev    back up the dev database, apply strictly in order, verify. Run only after "rehearse" passed.
 *
 * DATABASE_URL (apps/api/.env) is the dev database. TEST_DATABASE_URL (apps/api/.env.test) only supplies a server login that may create the disposable database.
 * Connection details are never printed. Backups go outside the repository.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {spawnSync} = require('child_process');
const dotenv = require('dotenv');
const {Pool} = require('pg');
const {applyStrict, verify, ROLLBACK, files} = require('./patps-migrations.cjs');

const API = path.resolve(__dirname, '..');
const PG_BIN = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/18/bin/';
const BACKUPS = process.env.PATPS_BACKUP_DIR || 'C:/Users/cj_wo/isavecloud-backups';
const mode = process.argv[2];

function env(file) { return dotenv.parse(fs.readFileSync(path.join(API, file), 'utf8')); }
function pgEnv(url) {
  const u = new URL(url);
  return {...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1))};
}
const withDb = (url, db) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };
const run = (tool, args, e) => spawnSync(PG_BIN + tool, args, {env: e, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024});
const CORE = ['users', 'devices', 'recovery_cases', 'device_backups', 'device_commands'];
async function counts(pool) {
  const out = {};
  for (const t of CORE) { try { out[t] = (await pool.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n; } catch { out[t] = null; } }
  return out;
}
const say = (m) => console.log(m);

function backup(devUrl) {
  fs.mkdirSync(BACKUPS, {recursive: true});
  const file = `${BACKUPS}/isavecloud-dev-before-patps-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`;
  const dump = run('pg_dump.exe', ['-Fc', '--no-owner', '-f', file], pgEnv(devUrl));
  if (dump.status !== 0) throw new Error(`pg_dump failed: ${(dump.stderr || '').replace(/password[^\n]*/gi, '***').slice(0, 200)}`);
  const list = run('pg_restore.exe', ['--list', file], pgEnv(devUrl));
  const entries = (list.stdout || '').split('\n').filter((l) => /TABLE DATA/.test(l)).length;
  if (list.status !== 0 || !entries) throw new Error('the backup could not be read back');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  say(`BACKUP   ${file}  tables:${entries}  bytes:${fs.statSync(file).size}  sha256:${sha}`);
  return file;
}

async function rehearse() {
  const devUrl = env('.env').DATABASE_URL; const adminUrl = env('.env.test').TEST_DATABASE_URL;
  if (!devUrl || !adminUrl) throw new Error('DATABASE_URL and TEST_DATABASE_URL are required');
  const dump = backup(devUrl);
  const name = `isavecloud_rehearsal_test_${crypto.randomBytes(3).toString('hex')}`;
  const admin = new Pool({connectionString: adminUrl, max: 1, connectionTimeoutMillis: 8000});
  let copy;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    say(`CREATED  disposable database ${name}`);
    const copyUrl = withDb(adminUrl, name);
    const restore = run('pg_restore.exe', ['--no-owner', '--dbname', name, dump], pgEnv(withDb(adminUrl, name)));
    if (restore.status > 1) throw new Error(`pg_restore failed: ${(restore.stderr || '').replace(/password[^\n]*/gi, '***').slice(0, 300)}`);
    say(`RESTORED the dev backup into the disposable copy${restore.status === 1 ? ' (with warnings)' : ''}`);
    copy = new Pool({connectionString: copyUrl, max: 3, connectionTimeoutMillis: 8000});
    const client = await copy.connect();
    const before = await counts(copy);
    say(`ORDER    ${files().join(' -> ')}`);
    await applyStrict(client, files(), say);
    let problems = await verify(copy);
    say(`VERIFY   after first apply: ${problems.length ? problems.join('; ') : 'all tables, triggers and indexes present'}`);
    if (problems.length) throw new Error('verification failed');
    await applyStrict(client, files(), (m) => say(`  again  ${m}`));
    problems = await verify(copy);
    say(`IDEMPOTENT second apply: ${problems.length ? problems.join('; ') : 'ok, nothing changed'}`);
    if (problems.length) throw new Error('second apply broke something');
    // rollback must refuse without the confirmation, then work with it
    let refused = false;
    try { await client.query('BEGIN'); await client.query(fs.readFileSync(ROLLBACK, 'utf8')); await client.query('COMMIT'); } catch { refused = true; await client.query('ROLLBACK').catch(() => {}); }
    if (!refused) throw new Error('the rollback ran without confirmation');
    say('ROLLBACK refused without confirmation (as designed)');
    await client.query(`SET patps.confirm_rollback = 'yes'`);
    await client.query(fs.readFileSync(ROLLBACK, 'utf8'));
    await client.query(`RESET patps.confirm_rollback`);
    const left = (await copy.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'arpe\\_%' OR table_name LIKE 'sil\\_%' OR table_name LIKE 'endpoint\\_%' OR table_name LIKE 'patps\\_%' OR table_name LIKE 'dfe\\_%')`)).rows.map((r) => r.table_name);
    say(`ROLLBACK removed the PATPS tables: ${left.length ? `STILL PRESENT ${left.join(', ')}` : 'none left'}`);
    if (left.length) throw new Error('rollback left tables behind');
    await applyStrict(client, files(), (m) => say(`  re-apply ${m}`));
    problems = await verify(copy);
    say(`RE-APPLY after rollback: ${problems.length ? problems.join('; ') : 'ok'}`);
    if (problems.length) throw new Error('re-apply after rollback failed');
    const after = await counts(copy);
    say(`ROWS     before ${JSON.stringify(before)}  after ${JSON.stringify(after)}  ${JSON.stringify(before) === JSON.stringify(after) ? 'unchanged' : 'CHANGED'}`);
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('core tables changed');
    client.release();
    say('REHEARSAL PASSED. The dev database was not touched.');
  } finally {
    if (copy) await copy.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
    say(`DROPPED  disposable database ${name}`);
  }
}

async function applyDev() {
  const devUrl = env('.env').DATABASE_URL;
  if (!devUrl) throw new Error('DATABASE_URL is required');
  backup(devUrl);
  const pool = new Pool({connectionString: devUrl, max: 3, connectionTimeoutMillis: 8000});
  try {
    const client = await pool.connect();
    const before = await counts(pool);
    await applyStrict(client, files(), say);
    const problems = await verify(pool);
    const after = await counts(pool);
    say(`VERIFY   ${problems.length ? problems.join('; ') : 'all tables, triggers and indexes present'}`);
    say(`ROWS     before ${JSON.stringify(before)}  after ${JSON.stringify(after)}`);
    client.release();
    if (problems.length) process.exitCode = 1;
  } finally { await pool.end(); }
}

(async () => {
  if (mode === 'rehearse') await rehearse();
  else if (mode === 'apply-dev') await applyDev();
  else { console.log('usage: node scripts/rehearse-patps-migrations.cjs rehearse|apply-dev'); process.exitCode = 2; }
})().catch((e) => { console.error('FAILED:', String(e.message || e).replace(/postgres(ql)?:\/\/[^\s]+/g, '<url>').slice(0, 400)); process.exitCode = 1; });

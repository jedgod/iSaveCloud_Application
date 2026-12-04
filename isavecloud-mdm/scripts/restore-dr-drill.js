'use strict';

/**
 * iSaveCloud MDM: encrypted PostgreSQL disaster-recovery restore drill.
 *
 * What it does, in order, and always cleans up (the temporary database and the decrypted dump are removed even when a check fails):
 *   1. verify the encrypted backup's SHA-256 checksum
 *   2. decrypt it with the supplied age identity into a private temporary directory
 *   3. confirm PostgreSQL can read the archive
 *   4. create a NEW, uniquely named database on an explicitly allow-listed host (it never restores over an existing database)
 *   5. restore the archive into that database
 *   6. compare every restored mdm._migrations name and checksum with the repository's migration files
 *   7. confirm the critical MDM tables exist, and print row COUNTS only (never row contents)
 *   8. drop the temporary database and delete the decrypted dump
 *
 * Required environment:
 *   BACKUP_FILE=/secure/backups/mdm-<stamp>.dump.age
 *   BACKUP_CHECKSUM_FILE=/secure/backups/mdm-<stamp>.dump.age.sha256     (sha256sum format, as written by backup-postgres.sh)
 *   AGE_IDENTITY_FILE=/secure/keys/backup-age-identity.txt               (the PRIVATE key; keep it off the backup host)
 *   DRILL_ADMIN_DATABASE_URL=postgresql://user:pass@dr-host:5432/postgres (must be the "postgres" maintenance database)
 *   DRILL_ALLOWED_HOSTS=dr-host                                          (comma separated; the URL's host must be listed)
 * Optional:
 *   AGE_BIN, PG_RESTORE_BIN   full paths when the tools are not on PATH (e.g. on Windows)
 *
 * This proves DATABASE recovery. It does NOT prove Redis/BullMQ recovery, KMS key recovery, Apple or Google provider connectivity, or that the
 * restored application starts and serves traffic. Those need their own drills.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {Client} = require('pg');

const REQUIRED_TABLES = [
  'tenant', 'device', 'command', 'approval', 'policy', 'audit_event', 'outbox', 'provider_event', 'enrollment_session', 'tenant_member', 'apple_server', 'android_enterprise',
];

function required(env, name) {
  const value = env[name];
  if (!value || !value.trim()) throw new Error(`${name} is required`);
  return value.trim();
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

/** Runs a tool. stderr is captured so a failure explains itself; stdout is shown only when asked for. */
function run(command, args, {showOutput = true} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: ['ignore', showOutput ? 'inherit' : 'ignore', 'pipe']});
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => reject(new Error(`could not run ${command}: ${error.message}`)));
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 600)}` : ''}`))));
  });
}

/** Same name ordering and hashing as scripts/apply-migrations.js (BOM removed before hashing), so a mismatch means a real difference. */
function readLocalMigrations(root = path.join(__dirname, '..', 'prisma', 'migrations')) {
  if (!fs.existsSync(root)) throw new Error(`Migration directory not found: ${root}`);
  return fs.readdirSync(root, {withFileTypes: true})
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'migration.sql')))
    .map(entry => {
      const sql = fs.readFileSync(path.join(root, entry.name, 'migration.sql'), 'utf8').replace(/^﻿/, '');
      return {name: entry.name, checksum: crypto.createHash('sha256').update(sql).digest('hex')};
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function verifyBackupChecksum(backupFile, checksumFile) {
  if (!fs.existsSync(backupFile)) throw new Error(`Encrypted backup not found: ${backupFile}`);
  if (!fs.existsSync(checksumFile)) throw new Error(`Backup checksum file not found: ${checksumFile}`);
  const expected = fs.readFileSync(checksumFile, 'utf8').trim().split(/\s+/)[0].toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('Checksum file does not contain a valid SHA-256 digest');
  const actual = crypto.createHash('sha256').update(fs.readFileSync(backupFile)).digest('hex');
  if (actual !== expected) throw new Error('Encrypted backup SHA-256 checksum mismatch');
}

function createTemporaryDatabaseUrl(adminUrl, databaseName) {
  const target = new URL(adminUrl);
  target.pathname = `/${databaseName}`;
  target.searchParams.delete('schema');
  return target.toString();
}

function compareMigrationChecksums(local, restoredRows) {
  const restored = new Map(restoredRows.map(row => [row.name, row.checksum]));
  const localNames = new Set(local.map(item => item.name));
  const errors = [];
  for (const migration of local) {
    const checksum = restored.get(migration.name);
    if (!checksum) errors.push(`Missing restored migration: ${migration.name}`);
    else if (checksum !== migration.checksum) errors.push(`Checksum mismatch: ${migration.name}`);
  }
  for (const name of restored.keys()) if (!localNames.has(name)) errors.push(`Unexpected migration in backup: ${name}`);
  if (errors.length) throw new Error(`Migration verification failed:\n- ${errors.join('\n- ')}`);
}

/** Refuses anything that is not an explicitly allow-listed maintenance database. Returns the parsed configuration. */
function validateConfig(env = process.env) {
  const adminUrl = required(env, 'DRILL_ADMIN_DATABASE_URL');
  const allowedHosts = required(env, 'DRILL_ALLOWED_HOSTS').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  const admin = new URL(adminUrl);
  if (!['postgres:', 'postgresql:'].includes(admin.protocol)) throw new Error('DRILL_ADMIN_DATABASE_URL must be a PostgreSQL URL');
  if (decodeURIComponent(admin.pathname.replace(/^\/+/, '')) !== 'postgres') throw new Error('DRILL_ADMIN_DATABASE_URL must connect to the postgres maintenance database, not an application database');
  if (!allowedHosts.includes(admin.hostname.toLowerCase())) throw new Error(`Refusing to run: host "${admin.hostname}" is not in DRILL_ALLOWED_HOSTS`);
  if (env.DRILL_KEEP_DATABASE === 'true') throw new Error('DRILL_KEEP_DATABASE=true is intentionally unsupported; this drill always cleans up');
  return {
    backupFile: path.resolve(required(env, 'BACKUP_FILE')),
    checksumFile: path.resolve(required(env, 'BACKUP_CHECKSUM_FILE')),
    ageIdentityFile: path.resolve(required(env, 'AGE_IDENTITY_FILE')),
    adminUrl,
    ageBin: env.AGE_BIN || 'age',
    pgRestoreBin: env.PG_RESTORE_BIN || 'pg_restore',
  };
}

async function verifyRestoredDatabase(databaseUrl, localMigrations) {
  const client = new Client({connectionString: databaseUrl});
  await client.connect();
  try {
    const table = await client.query(`SELECT to_regclass('mdm._migrations') AS migration_table`);
    if (!table.rows[0].migration_table) throw new Error('Restored database is missing mdm._migrations');
    const migrations = await client.query(`SELECT name, checksum FROM mdm._migrations ORDER BY name`);
    if (migrations.rowCount === 0) throw new Error('Restored migration registry is empty');
    compareMigrationChecksums(localMigrations, migrations.rows);
    console.log(`PASS: ${localMigrations.length} migration checksums match the repository`);

    const tables = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'mdm' AND table_type = 'BASE TABLE'`);
    const present = new Set(tables.rows.map(row => row.table_name));
    const missing = REQUIRED_TABLES.filter(name => !present.has(name));
    if (missing.length) throw new Error(`Missing critical MDM tables: ${missing.join(', ')}`);
    console.log(`PASS: all ${REQUIRED_TABLES.length} critical MDM tables exist`);

    // Counts are operational evidence only. No row contents or user data are printed.
    const counts = await client.query(`SELECT (SELECT count(*) FROM mdm.tenant) AS tenants, (SELECT count(*) FROM mdm.device) AS devices, (SELECT count(*) FROM mdm.command) AS commands, (SELECT count(*) FROM mdm.audit_event) AS audit_events, (SELECT count(*) FROM mdm.outbox) AS outbox_events`);
    console.log('Restored row counts:', counts.rows[0]);
    const info = await client.query(`SELECT current_database() AS database_name, current_setting('server_version') AS postgres_version`);
    console.log('Restore target:', info.rows[0]);
  } finally {
    await client.end();
  }
}

async function main(env = process.env) {
  const config = validateConfig(env);
  if (!fs.existsSync(config.ageIdentityFile)) throw new Error('AGE_IDENTITY_FILE does not exist');

  verifyBackupChecksum(config.backupFile, config.checksumFile);
  console.log('PASS: encrypted backup checksum verified');

  const localMigrations = readLocalMigrations();
  if (!localMigrations.length) throw new Error('No local migration files were found');

  const databaseName = `isavecloud_drill_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  // The decrypted dump lives outside the repository, in an owner-only directory. age creates the output file itself.
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'isavecloud-dr-'));
  fs.chmodSync(temporaryDirectory, 0o700);
  const decryptedDump = path.join(temporaryDirectory, 'restore.dump');

  let databaseCreated = false;
  const adminClient = new Client({connectionString: config.adminUrl});
  let adminConnected = false;
  try {
    console.log('Decrypting encrypted backup...');
    await run(config.ageBin, ['--decrypt', '--identity', config.ageIdentityFile, '--output', decryptedDump, config.backupFile]);
    console.log('PASS: backup decrypted');

    await run(config.pgRestoreBin, ['--list', decryptedDump], {showOutput: false});
    console.log('PASS: PostgreSQL archive is readable');

    await adminClient.connect();
    adminConnected = true;
    await adminClient.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
    databaseCreated = true;
    console.log(`Created isolated restore database: ${databaseName}`);

    const targetUrl = createTemporaryDatabaseUrl(config.adminUrl, databaseName);
    console.log('Restoring backup into the temporary database...');
    await run(config.pgRestoreBin, ['--exit-on-error', '--no-owner', '--no-acl', '--dbname', targetUrl, decryptedDump]);
    console.log('PASS: PostgreSQL restore completed');

    await verifyRestoredDatabase(targetUrl, localMigrations);
    console.log('PASS: disaster-recovery restore drill completed');
  } finally {
    if (databaseCreated) {
      try {
        await adminClient.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(databaseName)} WITH (FORCE)`);
        console.log(`Cleaned up temporary database: ${databaseName}`);
      } catch (cleanupError) {
        console.error(`CRITICAL: could not drop temporary database ${databaseName}: ${cleanupError.message}`);
        console.error('An operator must remove this isolated drill database after inspection.');
        process.exitCode = 2;
      }
    }
    if (adminConnected) await adminClient.end().catch(() => undefined);
    fs.rmSync(temporaryDirectory, {recursive: true, force: true});
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('DISASTER-RECOVERY DRILL FAILED');
    console.error(error.message);
    process.exitCode = process.exitCode || 1;
  });
}

module.exports = {REQUIRED_TABLES, quoteIdentifier, readLocalMigrations, verifyBackupChecksum, createTemporaryDatabaseUrl, compareMigrationChecksums, validateConfig, main};

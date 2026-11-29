// Creates a custom-format PostgreSQL backup outside the repository, then checks that pg_restore can read its table of contents.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const dotenv = require('dotenv');

dotenv.config({path: path.resolve(__dirname, '../apps/api/.env')});
dotenv.config({path: path.resolve(__dirname, '../.env'), override: false});

function executable(name) {
  const candidates = [
    process.env[`${name.toUpperCase()}_PATH`],
    ...['18', '17', '16', '15', '14'].map(version => `C:/Program Files/PostgreSQL/${version}/bin/${name}.exe`),
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || name;
}

function connectionArgs() {
  const args = [];
  const env = {...process.env};
  if (env.DATABASE_URL) {
    const url = new URL(env.DATABASE_URL);
    args.push('--host', url.hostname, '--port', url.port || '5432', '--username', decodeURIComponent(url.username), '--dbname', decodeURIComponent(url.pathname.slice(1)));
    if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
    if (url.searchParams.has('sslmode')) env.PGSSLMODE = url.searchParams.get('sslmode');
  } else {
    for (const [key, flag] of [['PGHOST', '--host'], ['PGPORT', '--port'], ['PGUSER', '--username'], ['PGDATABASE', '--dbname']]) {
      if (env[key]) args.push(flag, env[key]);
    }
    if (env.PGPASSWORD) env.PGPASSWORD = env.PGPASSWORD;
  }
  return {args, env};
}

function run(binary, args, env) {
  const result = spawnSync(binary, args, {encoding: 'utf8', env, windowsHide: true, maxBuffer: 32 * 1024 * 1024});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(binary)} failed with exit code ${result.status}: ${String(result.stderr || '').trim().slice(0, 500)}`);
  return result.stdout || '';
}

function main() {
  const {args: dbArgs, env} = connectionArgs();
  if (!dbArgs.length) throw new Error('Set DATABASE_URL or PGHOST/PGUSER/PGDATABASE in apps/api/.env.');
  const target = path.join(os.tmpdir(), `isavecloud-pre-key-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const dump = executable('pg_dump');
  const restore = executable('pg_restore');
  run(dump, [...dbArgs, '--format=custom', '--no-owner', `--file=${target}`], env);
  const listing = run(restore, ['--list', target], env);
  const entries = listing.split(/\r?\n/).filter(line => line && !line.startsWith(';')).length;
  if (!fs.existsSync(target) || fs.statSync(target).size < 1024 || entries < 1) throw new Error('Backup archive verification failed.');
  console.log(JSON.stringify({backupFile: target, bytes: fs.statSync(target).size, archiveEntries: entries, verified: true}));
}

try { main(); } catch (error) {
  console.error(error instanceof Error ? error.message : 'Database backup failed.');
  process.exitCode = 1;
}

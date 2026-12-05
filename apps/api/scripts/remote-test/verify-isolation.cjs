'use strict';
/**
 * Proves the remote test API cannot connect to or modify the development database isavecloud. Prints PASS/FAIL per check and no secret.
 *   1. The remote role's login is refused by database isavecloud (connection attempt with the remote credentials).
 *   2. The remote role is not a superuser and cannot create roles or databases; PostgreSQL reports no CONNECT on isavecloud for it.
 *   3. .env.remote-test holds no credential or URL of the development database (compared with apps/api/.env, never printed).
 *   4. If the remote API is running (port 4112): it answers, and every session of the remote role is in isavecloud_remote_test.
 * Usage (from apps/api): node scripts/remote-test/verify-isolation.cjs
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { loadRemoteTestEnv, API, NAME } = require('./env.cjs');

const results = [];
const check = (ok, label) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); };

async function main() {
  const devValues = dotenv.parse(fs.readFileSync(path.join(API, '.env'))); // read for comparison only, before env.cjs disables dotenv
  const env = loadRemoteTestEnv();
  const { Client } = require('pg');

  const toDev = new URL(env.url); toDev.pathname = '/isavecloud';
  const probe = new Client({ connectionString: toDev.toString(), connectionTimeoutMillis: 5000 });
  try {
    await probe.connect();
    await probe.end();
    check(false, 'remote role is refused by database isavecloud (it was able to connect)');
  } catch (error) {
    check(error.code === '42501', `remote role is refused by database isavecloud (${error.code || 'error'}: ${String(error.message).replace(/".*?"/g, '…')})`);
  }

  const c = new Client({ connectionString: env.url });
  await c.connect();
  try {
    const r = (await c.query(`SELECT current_database() AS db, current_user AS role, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls,
      has_database_privilege(current_user, 'isavecloud', 'CONNECT') AS dev_connect, has_database_privilege(current_user, 'isavecloud', 'CREATE') AS dev_create
      FROM pg_roles WHERE rolname = current_user`)).rows[0];
    check(r.db === NAME && r.role === NAME, `remote API credentials open ${NAME} as ${NAME}`);
    check(!r.rolsuper && !r.rolcreatedb && !r.rolcreaterole && !r.rolbypassrls, 'remote role: not superuser, cannot create databases or roles, no RLS bypass');
    check(!r.dev_connect && !r.dev_create, 'PostgreSQL grants the remote role no CONNECT or CREATE on isavecloud');

    const devUrl = devValues.DATABASE_URL ? new URL(devValues.DATABASE_URL) : null;
    const devSecrets = [devValues.DATABASE_URL, devUrl && decodeURIComponent(devUrl.password), devValues.JWT_SECRET, devValues.MDM_SERVICE_SECRET].filter((v) => v && v.length >= 8);
    const leaks = Object.entries(env.values).filter(([, v]) => devSecrets.some((s) => String(v).includes(s)) || /\/isavecloud(\?|$)/.test(String(v)));
    check(leaks.length === 0, `.env.remote-test carries no development database credential, URL or JWT secret${leaks.length ? ` (found in: ${leaks.map(([k]) => k).join(', ')})` : ''}`);
    check(!('MDM_SERVICE_URL' in env.values), '.env.remote-test does not point at the MDM service (which uses isavecloud)');

    const port = Number(env.values.PORT || 4112);
    let up = false;
    try { up = (await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(3000) })).ok; } catch { up = false; }
    if (up) {
      const sessions = (await c.query(`SELECT datname, count(*)::int AS n FROM pg_stat_activity WHERE usename = $1 AND pid <> pg_backend_pid() GROUP BY 1`, [NAME])).rows;
      check(sessions.length > 0 && sessions.every((s) => s.datname === NAME), `running API on port ${port}: its sessions are all in ${NAME} (${sessions.map((s) => `${s.datname}×${s.n}`).join(', ') || 'none open'})`);
    } else {
      console.log(`SKIP  remote API is not running on port ${port}`);
    }
  } finally {
    await c.end();
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `${failed} check(s) FAILED` : 'All isolation checks passed.');
  process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(`Isolation check could not run: ${error.message}`); process.exit(1); });

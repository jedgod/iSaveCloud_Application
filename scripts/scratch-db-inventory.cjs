#!/usr/bin/env node
'use strict';
// READ-ONLY inventory of the disposable test databases on the TEST_DATABASE_URL server. It never drops, alters or connects as another role, and it never
// terminates a session. For each database named like the test harnesses' scratch databases it reports: exact name, owner, size, creation order (oid; PostgreSQL
// keeps no creation timestamp), whether it holds an iSaveCloud `users` table and what kind of accounts, and every session on it (role, application, state).
// Provenance cannot be proven from the database alone, so nothing is ever marked "safe to delete" here: a database qualifies only when someone who created it
// names it in an explicit list, and only if it also has no sessions. Everything else is "leave intact, ask".
//   node scripts/scratch-db-inventory.cjs [--created-by-me name1,name2]
const path = require('path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules', 'dotenv')).config({ path: path.join(root, 'apps/api/.env.test') });
const { Pool } = require(path.join(root, 'node_modules', 'pg'));
const args = process.argv.slice(2);
const claimed = new Set(String((args[args.indexOf('--created-by-me') + 1] || '')).split(',').map(s => s.trim()).filter(Boolean));
const PATTERN = /^isavecloud_[a-z0-9_]*test_[0-9a-f]{8}$/;

(async () => {
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const url = new URL(process.env.TEST_DATABASE_URL);
  console.log(`server ${url.hostname}:${url.port || 5432}, connected database ${url.pathname.slice(1)} (read-only inventory)\n`);
  const dbs = (await admin.query(
    `SELECT d.datname, d.oid, pg_get_userbyid(d.datdba) AS owner, pg_database_size(d.datname) AS bytes, s.numbackends
       FROM pg_database d JOIN pg_stat_database s ON s.datname = d.datname WHERE NOT d.datistemplate ORDER BY d.oid`)).rows;
  const sessions = (await admin.query(`SELECT datname, usename, application_name, state FROM pg_stat_activity WHERE datname IS NOT NULL AND pid <> pg_backend_pid()`)).rows;
  const rows = [];
  for (const d of dbs) {
    if (!/^isavecloud/.test(d.datname)) continue;
    const entry = { name: d.datname, oid: Number(d.oid), owner: d.owner, mb: Math.round(Number(d.bytes) / 1048576), harnessName: PATTERN.test(d.datname), sessions: sessions.filter(x => x.datname === d.datname), users: null, accounts: null };
    if (entry.harnessName) {
      const u = new URL(process.env.TEST_DATABASE_URL); u.pathname = `/${d.datname}`;
      const probe = new Pool({ connectionString: u.toString(), max: 1 });
      try {
        const r = (await probe.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE email LIKE '%@example.com' OR email LIKE '%@example.invalid')::int AS example FROM users`)).rows[0];
        entry.users = r.n; entry.accounts = r.n === r.example ? 'only example.com/.invalid test accounts' : 'contains other accounts';
      } catch { entry.accounts = 'no iSaveCloud users table readable'; } finally { await probe.end(); }
    }
    rows.push(entry);
  }
  for (const e of rows) {
    const idle = e.sessions.length === 0;
    let verdict;
    if (!e.harnessName) verdict = 'NOT a harness-named database: leave intact';
    else if (e.accounts === 'contains other accounts') verdict = 'holds non-test accounts: leave intact';
    else if (!claimed.has(e.name)) verdict = 'provenance unverified (no creation record): leave intact, ask';
    else if (!idle) verdict = 'named as created by me but has sessions: leave intact';
    else verdict = 'named as created by me, test accounts only, no sessions: eligible for an explicit drop';
    console.log(`${e.name}\n  owner=${e.owner} size=${e.mb}MB oid=${e.oid} harnessName=${e.harnessName} accounts=${e.accounts ?? 'n/a'}${e.users != null ? ` (${e.users})` : ''}\n  sessions=${e.sessions.length ? e.sessions.map(x => `${x.usename}/${x.application_name || '-'}/${x.state || 'n/a'}`).join('; ') : 'none'}\n  => ${verdict}\n`);
  }
  console.log(`${rows.length} iSaveCloud-named databases listed; none were modified.`);
  await admin.end();
})().catch(error => { console.error('inventory failed:', String(error.message || error).slice(0, 160)); process.exit(1); });

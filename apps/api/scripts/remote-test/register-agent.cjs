'use strict';
/**
 * Operator step for the disposable remote test database only: approves the agent application (package + signing certificate SHA-256), using the
 * same registry function an operator uses (src/r6/agent-applications.cjs). There is deliberately no HTTP route for this.
 * Usage (from apps/api): node scripts/remote-test/register-agent.cjs <sha256 digest, hex or colon-separated> [package]
 */
const path = require('path');
const { loadRemoteTestEnv, API } = require('./env.cjs');

async function main() {
  const env = loadRemoteTestEnv();
  const [digest, packageName = 'com.isavecloud.agent'] = process.argv.slice(2);
  if (!digest) throw new Error('Pass the signing certificate SHA-256');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: env.url, max: 1 });
  try {
    const db = (await pool.query('SELECT current_database() AS db')).rows[0].db;
    if (db !== env.name) throw new Error(`refusing: connected to ${db}`);
    const id = await require(path.join(API, 'src/r6/agent-applications.cjs')).register(pool, { packageName, certDigests: [digest], note: 'remote-lock test (debug-signed agent)' });
    console.log(`Approved ${packageName} in ${db} as application ${id}.`);
  } finally { await pool.end(); }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });

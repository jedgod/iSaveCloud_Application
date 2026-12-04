// SYNTHETIC local load test of the real API process against a disposable PostgreSQL database. It measures this machine
// (load generator and database share it), NOT production capacity. Never point it at a shared or production database.
//   node scripts/capacity/api-load.cjs [--users 5000] [--audit-rows 50000] [--seconds 15] [--concurrency 50]
// Needs apps/api/.env.test (TEST_DATABASE_URL of a local throwaway server). Creates and drops its own database.
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const {spawn} = require('child_process');
const root = path.resolve(__dirname, '../..').split(path.sep).join('/');
require(`${root}/node_modules/dotenv`).config({path: `${root}/apps/api/.env.test`});

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
};
const USERS = arg('users', 5000);
const AUDIT_ROWS = arg('audit-rows', 50000);
const SECONDS = arg('seconds', 15);
const CONCURRENCY = arg('concurrency', 50);
const PORT = 4130;
const PASSWORD = 'Correct-Horse-Battery-Staple-1!';

const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

function request(agent, method, urlPath, {headers = {}, body} = {}) {
  return new Promise(resolve => {
    const started = process.hrtime.bigint();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({host: '127.0.0.1', port: PORT, path: urlPath, method, agent, headers: {...headers, ...(payload ? {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload)} : {})}}, res => {
      res.resume();
      res.on('end', () => resolve({status: res.statusCode, ms: Number(process.hrtime.bigint() - started) / 1e6}));
    });
    req.on('error', () => resolve({status: 0, ms: Number(process.hrtime.bigint() - started) / 1e6}));
    req.setTimeout(30000, () => req.destroy());
    req.setNoDelay(true); // avoid Nagle + delayed-ACK stalls (~100 ms per request with a body on Windows loopback)
    req.end(payload);
  });
}

async function scenario(name, concurrency, makeCall, okStatuses) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return {name, concurrency, requests: 1, rps: 0, p50: 0, p95: 0, p99: 0, max: 0, errorRate: 0, statuses: {}};
  const agent = new http.Agent({keepAlive: true, maxSockets: concurrency});
  const latencies = [];
  const statuses = {};
  const deadline = Date.now() + SECONDS * 1000;
  let errors = 0;
  await Promise.all(Array.from({length: concurrency}, async (_, worker) => {
    let n = 0;
    while (Date.now() < deadline) {
      const result = await makeCall(worker, n++, agent);
      latencies.push(result.ms);
      statuses[result.status] = (statuses[result.status] || 0) + 1;
      if (!okStatuses.includes(result.status)) errors += 1;
    }
  }));
  agent.destroy();
  latencies.sort((a, b) => a - b);
  const total = latencies.length;
  return {name, concurrency, requests: total, rps: Math.round(total / SECONDS), p50: +percentile(latencies, 50).toFixed(1), p95: +percentile(latencies, 95).toFixed(1), p99: +percentile(latencies, 99).toFixed(1), max: +latencies[total - 1].toFixed(1), errorRate: +(errors / Math.max(1, total) * 100).toFixed(2), statuses};
}

(async () => {
  const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require(`${root}/apps/api/test/helpers/scratch-db.js`);
  const scratch = await createScratchDatabase('isavecloud_capacity_test');
  Object.assign(process.env, {
    NODE_ENV: 'test',
    JWT_SECRET: 'capacity-jwt-secret-'.padEnd(40, 'x'),
    REFRESH_TOKEN_PEPPER: 'capacity-pepper-'.padEnd(40, 'p'),
    AUTH_RATE_LIMIT_MAX: '1000000',
    OCR_RATE_LIMIT_MAX: '1000000',
    PORT: String(PORT),
  });
  const dbModule = require(`${root}/apps/api/src/db`);
  const db = dbModule.pool;
  db.on('error', () => {}); // the outage test terminates idle backends of this pool too
  let server;
  try {
    await applyRepoMigrations(db);
    await dbModule.initializeDatabase();
    const authModule = require(`${root}/apps/api/src/routes/auth`);
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require(`${root}/apps/api/src/services/ownership-documents`).ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    // Normally created lazily by the operations routes; without it every write pays for a failing lookup (~100 ms here) and the numbers are meaningless.
    await db.query('CREATE TABLE IF NOT EXISTS operations_settings (key TEXT PRIMARY KEY, value JSONB)');
    const {signAccessToken} = require(`${root}/apps/api/src/middleware/auth`);

    // ---- seed: users, one session each for the first 200 (token pool), audit history
    const hash = await authModule.hashPassword(PASSWORD);
    const seedStarted = Date.now();
    for (let offset = 0; offset < USERS; offset += 500) {
      const values = [];
      const params = [];
      for (let i = offset; i < Math.min(USERS, offset + 500); i += 1) {
        const id = `cap-user-${i}`;
        params.push(id, `cap${i}@example.com`, hash);
        const b = params.length;
        values.push(`($${b - 2},$${b - 1},'Cap User',TRUE,'USER','pro','pro','active',25,3,TRUE,$${b})`);
      }
      await db.query(`INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, password_hash) VALUES ${values.join(',')}`, params);
    }
    await db.query(`INSERT INTO device_audit_logs (id, "userId", action, severity, metadata) SELECT gen_random_uuid()::text, 'cap-user-' || (g % ${USERS}), 'SEED_EVENT', 'INFO', '{}'::jsonb FROM generate_series(1, ${AUDIT_ROWS}) g`);
    const tokens = [];
    for (let i = 0; i < 200; i += 1) {
      const sid = crypto.randomUUID();
      await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,'x',$3,$4,NOW())`, [sid, `cap-user-${i}`, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
      tokens.push(signAccessToken({sub: `cap-user-${i}`, email: `cap${i}@example.com`, sid}));
    }
    console.log(`seeded ${USERS} users and ${AUDIT_ROWS} audit rows in ${((Date.now() - seedStarted) / 1000).toFixed(1)}s`);

    const rtt = [];
    for (let i = 0; i < 100; i += 1) {
      const t = process.hrtime.bigint();
      await db.query('SELECT 1');
      rtt.push(Number(process.hrtime.bigint() - t) / 1e6);
    }
    rtt.sort((a, b) => a - b);
    console.log(`baseline database round trip (SELECT 1, sequential): p50 ${rtt[50].toFixed(1)} ms, p95 ${rtt[95].toFixed(1)} ms`);

    // ---- real server as a separate process (the load generator must not share its event loop)
    server = spawn(process.execPath, [...(process.env.CPU_PROF ? ['--cpu-prof', '--cpu-prof-dir=' + process.env.CPU_PROF] : []), '-r', `${root}/scripts/capacity/no-dotenv.cjs`, `${root}/apps/api/src/index.js`], {env: {...process.env}, stdio: ['ignore', 'pipe', 'pipe'], cwd: `${root}/apps/api`});
    let serverErr = ''; server.stderr.on('data', d => { serverErr += d; }); server.stdout.on('data', d => { serverErr += d; }); server.on('exit', c => console.log('server exited', c, serverErr.slice(-600)));
    for (let i = 0; i < 60; i += 1) {
      const r = await request(new http.Agent(), 'GET', '/health/live');
      if (r.status === 200) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    const auth = i => ({Authorization: `Bearer ${tokens[i % tokens.length]}`});
    const results = [];
    results.push(await scenario('GET /health/live (no dependencies)', CONCURRENCY, (w, n, a) => request(a, 'GET', '/health/live'), [200]));
    results.push(await scenario('GET /health/ready (database)', CONCURRENCY, (w, n, a) => request(a, 'GET', '/health/ready'), [200]));
    results.push(await scenario('GET /api/auth/sessions (JWT + DB, authenticated)', CONCURRENCY, (w, n, a) => request(a, 'GET', '/api/auth/sessions', {headers: auth(w + n)}), [200]));
    results.push(await scenario('DELETE /api/account guard path (risk step-up + audit write; 400 = guard passed)', CONCURRENCY, (w, n, a) => request(a, 'DELETE', '/api/account', {headers: auth(w + n), body: {confirmation: 'nope'}}), [400]));
    results.push(await scenario('POST /api/auth/login (password hashing)', 10, (w, n, a) => request(a, 'POST', '/api/auth/login', {body: {email: `cap${(w * 7919 + n) % USERS}@example.com`, password: PASSWORD}}), [200]));
    results.push(await scenario('POST /api/auth/login WRONG password (abuse path)', 10, (w, n, a) => request(a, 'POST', '/api/auth/login', {body: {email: `cap${(w * 31 + n) % USERS}@example.com`, password: 'wrong-password-123!'}}), [401]));

    const proof = await db.query(`SELECT count(*)::int c FROM device_audit_logs WHERE action = 'SENSITIVE_ACTION_AUTHORIZED'`);
    console.log(`proof the server used the scratch database: ${proof.rows[0].c} guard audit rows written there`);
    if (!proof.rows[0].c) { console.log('ABORT: server did not write to the scratch database'); process.exitCode = 1; }

    // ---- recovery: every server-side database connection is killed under load; the API must recover on its own
    const {Pool} = require(`${root}/node_modules/pg`);
    const killer = new Pool({connectionString: process.env.DATABASE_URL, max: 1});
    const statusesDuring = [];
    const stopAt = Date.now() + 8000;
    const outageAgent = new http.Agent({keepAlive: true, maxSockets: 20});
    const outageWorkers = Array.from({length: 20}, async (_, w) => {
      let n = 0;
      while (Date.now() < stopAt) statusesDuring.push((await request(outageAgent, 'GET', '/api/auth/sessions', {headers: auth(w + n++)})).status);
    });
    await new Promise(resolve => setTimeout(resolve, 2000));
    const killed = await killer.query('SELECT count(pg_terminate_backend(pid))::int c FROM pg_stat_activity WHERE datname = current_database() AND usename = current_user AND pid <> pg_backend_pid()');
    await Promise.all(outageWorkers);
    outageAgent.destroy();
    await killer.end();
    const lastFifty = statusesDuring.slice(-50);
    const recovered = lastFifty.length > 0 && lastFifty.every(status => status === 200);
    const badCount = statusesDuring.filter(status => status !== 200).length;
    console.log(`DB connection kill under load: ${killed.rows[0].c} backends terminated; ${badCount} of ${statusesDuring.length} requests not 200 in the 8 s window; last 50 all 200: ${recovered}; distinct statuses: ${[...new Set(statusesDuring)].join(',')}`);
    if (!recovered) process.exitCode = 1;

    console.log(`\nSYNTHETIC LOCAL RESULTS (${SECONDS}s per scenario, load generator and PostgreSQL on the same machine)`);
    console.table(results.map(({statuses, ...r}) => r));
    console.log(JSON.stringify(results.map(r => ({name: r.name, statuses: r.statuses}))));
    const failed = results.filter(r => r.errorRate > 1);
    console.log(failed.length ? `ERRORS above 1% in: ${failed.map(f => f.name).join('; ')}` : 'No scenario exceeded a 1% unexpected-status rate.');
    if (failed.length) process.exitCode = 1;
  } finally {
    if (server) server.kill();
    await db.end().catch(() => {});
    await scratch.drop().catch(() => {});
  }
})().catch(error => {
  console.error('capacity harness failed:', error && error.message);
  process.exit(1);
});

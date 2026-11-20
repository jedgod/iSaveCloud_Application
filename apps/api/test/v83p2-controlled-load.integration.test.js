/**
 * v8.3 controlled load test: concurrency invariants under parallel load, on a disposable PostgreSQL database.
 * It is a correctness-under-contention test with measured latency, NOT a capacity benchmark (single process, supertest, one
 * machine). Opt in with RUN_DB_TESTS=1. Scale with LOAD_SCALE (default 1). A JSON report is written to LOAD_REPORT or the
 * OS temp directory.
 *
 * Invariants asserted (strict): no 5xx anywhere; per-user device limits are exact; a single-use proof is consumed exactly once;
 * revoked tokens are dead for every later request; inactive subscriptions create nothing; the pool drains with no
 * connection stuck "idle in transaction". Latency is reported, with only a very loose guard.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');
const {bodyHash, proofMessage} = require('../src/lib/device-proof');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const SCALE = Math.max(1, Number(process.env.LOAD_SCALE) || 1);

const newKey = () => crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const spki = kp => kp.publicKey.export({type: 'spki', format: 'der'}).toString('base64');
const sign = (kp, ch, {action, method, path: p, body}) =>
  crypto.sign('sha256', Buffer.from(proofMessage({challengeId: ch.challengeId, nonce: ch.nonce, action, method, path: p, bodyHash: bodyHash(body)})), {key: kp.privateKey, dsaEncoding: 'der'}).toString('base64');

/** Run `tasks` (functions returning promises) with at most `limit` in flight; record each latency. */
async function runLimited(tasks, limit, latencies) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      const t0 = process.hrtime.bigint();
      results[i] = await tasks[i]();
      latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
  };
  await Promise.all(Array.from({length: Math.min(limit, tasks.length)}, worker));
  return results;
}
const pct = (arr, p) => (arr.length ? [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))] : 0);

describeDb('controlled load (real PostgreSQL, disposable)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let jwt;
  const report = {scale: SCALE, startedAt: new Date().toISOString(), scenarios: {}};

  async function createUser({plan = 'pro', status = 'active', maxDevices = 25} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'T',TRUE,'USER',$3::text,$3::text,$4,$5,20,TRUE)`, [id, email, plan, status, maxDevices]);
    return {id, email};
  }
  async function createSession(user, {kind = 'web', stepUp = true} = {}) {
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,client_kind) VALUES($1,$2,'x',$3,$4,$5,$6)`, [sid, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null, kind]);
    return sid;
  }
  const mint = (user, sid) => signAccessToken({sub: user.id, email: user.email, sid});
  const as = (user, sid, method, p) => request(app)[method](p).set('Authorization', `Bearer ${mint(user, sid)}`);
  const withToken = (token, method, p) => request(app)[method](p).set('Authorization', `Bearer ${token}`);
  const addDevice = (token, n = crypto.randomUUID().slice(0, 8)) => withToken(token, 'post', '/api/v1/devices').send({name: `dev-${n}`, type: 'PHONE'});
  const addMobile = (token, serial = crypto.randomUUID().slice(0, 10)) =>
    withToken(token, 'post', '/api/v1/devices/register-mobile').field('metadata', JSON.stringify({platform: 'android', ownershipConfirmed: true, serialNumber: `SN${serial}`, installationId: `inst-${serial}`, deviceFingerprint: `fp-${serial}`}));
  const deviceCount = async id => (await db.query('SELECT count(*)::int c FROM devices WHERE "userId"=$1', [id])).rows[0].c;
  const no5xx = rs => rs.filter(r => r.status >= 500).map(r => `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  const poolStats = () => ({total: db.totalCount, idle: db.idleCount, waiting: db.waitingCount});

  function record(name, latencies, extra = {}) {
    report.scenarios[name] = {requests: latencies.length, p50_ms: Math.round(pct(latencies, 50)), p95_ms: Math.round(pct(latencies, 95)), max_ms: Math.round(Math.max(0, ...latencies)), pool: poolStats(), ...extra};
    expect(pct(latencies, 95)).toBeLessThan(30000); // extreme guard only; latency is reported, not gated
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_load_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    process.env.COMMAND_SIGNING_SECRET = 'c'.repeat(40);
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const installed = await require('./helpers/schema-install').installSchema(pool);
    await pool.end();
    db = installed.appPool;
    jwt = require('../src/middleware/auth');
    ({signAccessToken} = jwt);
    app = require('../src/index').buildApp();
    const warm = await createUser();
    const sid = await createSession(warm);
    expect((await addDevice(mint(warm, sid))).status).toBe(201); // warm lazily created tables once (cold-start DDL race is not under test)
    expect((await addMobile(mint(warm, sid))).status).toBe(201);
  }, 240000);

  afterAll(async () => {
    report.finishedAt = new Date().toISOString();
    try {
      const out = process.env.LOAD_REPORT || path.join(os.tmpdir(), `isavecloud-load-report-${Date.now()}.json`);
      fs.writeFileSync(out, JSON.stringify(report, null, 2));
      console.log(`load report: ${out}\n${JSON.stringify(report.scenarios, null, 2)}`);
    } catch {
      /* report is best effort */
    }
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  it('authentication throughput: many users, many parallel authenticated reads, no errors', async () => {
    const users = [];
    for (let i = 0; i < 15; i++) {
      const u = await createUser();
      users.push({u, sid: await createSession(u)});
    }
    const lat = [];
    const total = 300 * SCALE;
    const results = await runLimited(Array.from({length: total}, (_, i) => () => {
      const {u, sid} = users[i % users.length];
      return as(u, sid, 'get', '/api/v1/me/entitlements');
    }), 40, lat);
    expect(no5xx(results)).toEqual([]);
    expect(results.every(r => r.status === 200)).toBe(true);
    record('auth_reads', lat);
  }, 300000);

  it('token revocation under load: after revoke, every later request with that token is refused; siblings keep working', async () => {
    const u = await createUser();
    const sid = await createSession(u);
    const victim = mint(u, sid);
    const sibling = mint(u, sid);
    const lat = [];
    const before = await runLimited(Array.from({length: 40}, () => () => withToken(victim, 'get', '/api/v1/me/entitlements')), 20, lat);
    expect(before.every(r => r.status === 200)).toBe(true);
    expect((await withToken(victim, 'post', '/api/v1/auth/tokens/revoke-current').send({})).status).toBe(200);
    const after = await runLimited(Array.from({length: 60 * SCALE}, () => () => withToken(victim, 'get', '/api/v1/me/entitlements')), 30, lat);
    expect(no5xx(after)).toEqual([]);
    expect(after.every(r => r.status === 401)).toBe(true);
    expect((await withToken(sibling, 'get', '/api/v1/me/entitlements')).status).toBe(200);
    record('revocation', lat);
  }, 300000);

  it('device quota is exact under contention: per-user limits hold across many users at once', async () => {
    const LIMIT = 3;
    const users = [];
    for (let i = 0; i < 8; i++) {
      const u = await createUser({maxDevices: LIMIT});
      users.push({u, token: mint(u, await createSession(u))});
    }
    const lat = [];
    const tasks = [];
    for (const {token} of users) for (let k = 0; k < 25 * SCALE; k++) tasks.push(() => (k % 2 ? addDevice(token) : addMobile(token)));
    const results = await runLimited(tasks.sort(() => Math.random() - 0.5), 40, lat);
    expect(no5xx(results)).toEqual([]);
    for (const {u} of users) expect(await deviceCount(u.id)).toBe(LIMIT);
    const created = results.filter(r => r.status === 201).length;
    expect(created).toBe(users.length * LIMIT);
    record('device_quota', lat, {created, refused: results.length - created});
  }, 300000);

  it('subscription enforcement under load: a canceled account creates nothing; lapsed and free accounts never exceed the free allowance', async () => {
    const canceled = await createUser({plan: 'pro', status: 'canceled', maxDevices: 25});
    const expired = await createUser({plan: 'free', status: 'expired', maxDevices: 1});
    const free = await createUser({plan: 'free', status: 'active', maxDevices: 1});
    const lat = [];
    const tasks = [];
    for (const u of [canceled, expired]) {
      const token = mint(u, await createSession(u));
      for (let k = 0; k < 40 * SCALE; k++) tasks.push(() => (k % 2 ? addDevice(token) : addMobile(token)));
    }
    const freeToken = mint(free, await createSession(free));
    for (let k = 0; k < 40 * SCALE; k++) tasks.push(() => (k % 2 ? addDevice(freeToken) : addMobile(freeToken)));
    const results = await runLimited(tasks, 40, lat);
    expect(no5xx(results)).toEqual([]);
    expect(await deviceCount(canceled.id)).toBe(0);
    // policy (v8.1): a lapsed account moved to the free plan keeps exactly the free-tier allowance, no more
    expect(await deviceCount(expired.id)).toBe(1);
    expect(await deviceCount(free.id)).toBe(1); // exactly the plan limit
    record('subscription_enforcement', lat);
  }, 300000);

  describe('device proof and recovery under contention', () => {
    async function keyedPhone() {
      const user = await createUser();
      const sid = await createSession(user, {kind: 'mobile'});
      const phone = crypto.randomUUID();
      const target = crypto.randomUUID();
      for (const id of [phone, target]) await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified','{}'::jsonb,NOW())`, [id, user.id, `d-${id.slice(0, 6)}`]);
      const kp = newKey();
      const ch = (await as(user, sid, 'post', `/api/v1/devices/${phone}/challenges`).send({action: 'enroll_key'})).body;
      const p = `/api/v1/devices/${phone}/keys`;
      const body = {algorithm: 'ES256', challengeId: ch.challengeId, publicKey: spki(kp)};
      expect((await as(user, sid, 'post', p).send({...body, signature: sign(kp, ch, {action: 'enroll_key', method: 'POST', path: p, body})})).status).toBe(201);
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [caseId, user.id, target]);
      return {user, sid, phone, target, kp, caseId};
    }
    const proofFor = async (f, action, method, p, body = {}) => {
      const ch = (await as(f.user, f.sid, 'post', `/api/v1/devices/${f.phone}/challenges`).send({action})).body;
      return {'x-device-challenge': ch.challengeId, 'x-device-signature': sign(f.kp, ch, {action, method, path: p, body})};
    };

    it('one proof, many parallel uses (across 6 accounts): exactly one success each, no duplicate commands', async () => {
      const lat = [];
      const outcomes = [];
      for (let i = 0; i < 6; i++) {
        const f = await keyedPhone();
        const p = `/api/v1/recovery/cases/${f.caseId}/lost-mode`;
        const headers = await proofFor(f, 'lost_mode_start', 'POST', p);
        const results = await runLimited(Array.from({length: 25 * SCALE}, () => () => as(f.user, f.sid, 'post', p).set(headers).send({})), 25, lat);
        expect(no5xx(results)).toEqual([]);
        expect(results.filter(r => r.status === 200)).toHaveLength(1);
        expect(results.filter(r => r.body && r.body.code === 'CHALLENGE_REPLAYED').length).toBe(results.length - 1);
        outcomes.push((await db.query(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND command='LOST_MODE_ACTIVATE'`, [f.target])).rows[0].c);
      }
      expect(outcomes.every(c => c === 1)).toBe(true);
      record('single_use_proof', lat);
    }, 300000);

    it('distinct valid proofs racing on one recovery case: no 5xx, and the command count matches the successes', async () => {
      const f = await keyedPhone();
      const p = `/api/v1/recovery/cases/${f.caseId}/lost-mode`;
      const proofs = [];
      for (let i = 0; i < 10; i++) proofs.push(await proofFor(f, 'lost_mode_start', 'POST', p)); // 10 = the open-challenge cap per session
      const lat = [];
      const results = await runLimited(proofs.map(h => () => as(f.user, f.sid, 'post', p).set(h).send({})), 10, lat);
      expect(no5xx(results)).toEqual([]);
      const ok = results.filter(r => r.status === 200).length;
      const commands = (await db.query(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND command='LOST_MODE_ACTIVATE'`, [f.target])).rows[0].c;
      expect(ok).toBeGreaterThanOrEqual(1);
      report.scenarios.lost_mode_race = {parallelProofs: 10, successes: ok, activateCommands: commands};
      expect(commands).toBeLessThanOrEqual(ok);
      record('lost_mode_race', lat, {successes: ok, activateCommands: commands});
    }, 300000);

    it('challenge flooding is capped per session and never produces a server error', async () => {
      const f = await keyedPhone();
      const lat = [];
      const results = await runLimited(Array.from({length: 40 * SCALE}, () => () => as(f.user, f.sid, 'post', `/api/v1/devices/${f.phone}/challenges`).send({action: 'lost_mode_start'})), 20, lat);
      expect(no5xx(results)).toEqual([]);
      const open = (await db.query(`SELECT count(*)::int c FROM device_challenges WHERE session_id=$1 AND consumed_at IS NULL AND expires_at > NOW()`, [f.sid])).rows[0].c;
      expect(open).toBeLessThanOrEqual(10);
      record('challenge_flood', lat, {openChallenges: open, issued: results.filter(r => r.status < 300).length});
    }, 300000);
  });

  it('after all load the connection pool drains and nothing is stuck in a transaction', async () => {
    await new Promise(r => setTimeout(r, 500));
    const stats = poolStats();
    expect(stats.waiting).toBe(0);
    const stuck = (await db.query(`SELECT count(*)::int c FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`)).rows[0].c;
    expect(stuck).toBe(0);
    const locks = (await db.query(`SELECT count(*)::int c FROM pg_locks WHERE NOT granted`)).rows[0].c;
    expect(locks).toBe(0);
    report.pool_final = {...stats, idleInTransaction: stuck, waitingLocks: locks};
  }, 60000);
});

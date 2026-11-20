/**
 * v8.3 phase 2 rollback rehearsal. On a disposable, populated PostgreSQL database:
 * apply the down-scripts newest-first, prove the guards refuse destructive steps, prove existing data survives and the API
 * keeps serving (degraded, not broken), then roll forward by re-applying the original migrations (twice: idempotent).
 * Opt in with RUN_DB_TESTS=1.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const API = path.join(__dirname, '..');
const sql = (dir, name) => fs.readFileSync(path.join(API, 'db', dir, name), 'utf8');
const UP = ['20261121_session_device_binding.sql', '20261122_device_proof_of_possession.sql', '20261123_admin_bootstrap.sql', '20261124_revoked_tokens.sql'];
const DOWN = {
  '20261124': '20261124_revoked_tokens.down.sql',
  '20261123': '20261123_admin_bootstrap.down.sql',
  '20261122': '20261122_device_proof_of_possession.down.sql',
  '20261121': '20261121_session_device_binding.down.sql',
};

describeDb('v8.3 phase 2 rollback rehearsal (real PostgreSQL, disposable)', () => {
  let scratch;
  let db;
  let app;
  let signAccessToken;

  const exists = async name => (await db.query('SELECT to_regclass($1) AS t', [name])).rows[0].t !== null;
  const hasColumn = async (table, col) => (await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name=$1 AND column_name=$2`, [table, col])).rowCount === 1;
  const count = async (q, p = []) => (await db.query(q, p)).rows[0].c;
  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'T',TRUE,'USER','pro','pro','active',25,20,TRUE)`, [id, email]);
    return {id, email};
  }
  async function createSession(user, extra = true) {
    const sid = crypto.randomUUID();
    const cols = extra ? ',client_kind' : '';
    const vals = extra ? ",'web'" : '';
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at${cols}) VALUES($1,$2,'x',$3,$4,NOW()${vals})`, [sid, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return sid;
  }
  const tokenFor = (u, sid) => signAccessToken({sub: u.id, email: u.email, sid});
  const get = (token, p) => request(app).get(p).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_rollback_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    process.env.COMMAND_SIGNING_SECRET = 'c'.repeat(40);
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    db = (await require('./helpers/schema-install').installSchema(pool)).appPool;
    await pool.end();
    ({signAccessToken} = require('../src/middleware/auth'));
    app = require('../src/index').buildApp();
  }, 240000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  const state = {};

  it('populates every v8.3 object so the rollback is rehearsed on real rows', async () => {
    state.user = await createUser();
    state.sid = await createSession(state.user);
    state.token = tokenFor(state.user, state.sid);
    const device = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,'d','PHONE','verified','{}'::jsonb,NOW())`, [device, state.user.id]);
    await db.query(`INSERT INTO device_keys (id,device_id,user_id,public_key) VALUES ($1,$2,$3,'AAAA')`, [crypto.randomUUID(), device, state.user.id]);
    await db.query(`INSERT INTO device_challenges (id,user_id,session_id,device_id,action,nonce,expires_at) VALUES ($1,$2,$3,$4,'bind_session','n',NOW()+INTERVAL '1 minute')`, [crypto.randomUUID(), state.user.id, state.sid, device]);
    await db.query(`INSERT INTO revoked_tokens (jti,user_id,expires_at) VALUES ($1,$2,NOW()+INTERVAL '1 hour')`, [crypto.randomUUID(), state.user.id]);
    await db.query(`UPDATE auth_sessions SET device_id=$2 WHERE id=$1`, [state.sid, device]);
    state.device = device;
    state.before = {users: await count('SELECT count(*)::int c FROM users'), sessions: await count('SELECT count(*)::int c FROM auth_sessions'), devices: await count('SELECT count(*)::int c FROM devices')};
    expect((await get(state.token, '/api/v1/me/entitlements')).status).toBe(200);
  });

  it('down 20261124: drops the deny-list; authentication keeps working and token revocation answers 503, not 500', async () => {
    await db.query(sql('rollback', DOWN['20261124']));
    expect(await exists('revoked_tokens')).toBe(false);
    expect((await get(state.token, '/api/v1/me/entitlements')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/tokens/revoke-current').set('Authorization', `Bearer ${state.token}`).send({})).status).toBe(503);
  });

  it('down 20261123: REFUSES once a bootstrap has completed (nothing is dropped), proceeds only with the explicit flag', async () => {
    await db.query(`INSERT INTO admin_bootstrap_state (singleton,completed_at,request_id,target_user_id) VALUES (TRUE,NOW(),'req','${state.user.id}')`);
    await expect(db.query(sql('rollback', DOWN['20261123']))).rejects.toThrow(/refusing: a Super Admin bootstrap has completed/);
    for (const t of ['admin_bootstrap_requests', 'admin_bootstrap_approvals', 'admin_bootstrap_state']) expect(await exists(t)).toBe(true);
    expect(await count('SELECT count(*)::int c FROM admin_bootstrap_state')).toBe(1);
    await db.query(`SET LOCAL isavecloud.allow_destroy_bootstrap_audit = 'on'; ${sql('rollback', DOWN['20261123'])}`);
    for (const t of ['admin_bootstrap_requests', 'admin_bootstrap_approvals', 'admin_bootstrap_state']) expect(await exists(t)).toBe(false);
  });

  it('down 20261122: REFUSES while an ACTIVE device key exists; with the flag it drops keys and columns, and sensitive actions degrade to step-up only', async () => {
    await expect(db.query(sql('rollback', DOWN['20261122']))).rejects.toThrow(/refusing: active device keys exist/);
    expect(await exists('device_keys')).toBe(true);
    expect(await hasColumn('auth_sessions', 'binding_strength')).toBe(true);

    await db.query(`SET LOCAL isavecloud.allow_key_downgrade = 'on'; ${sql('rollback', DOWN['20261122'])}`);
    expect(await exists('device_keys')).toBe(false);
    expect(await exists('device_challenges')).toBe(false);
    expect(await hasColumn('auth_sessions', 'binding_strength')).toBe(false);
    expect(await hasColumn('auth_sessions', 'client_kind')).toBe(false);

    // the API still serves; a fresh step-up session can still perform a recovery action (the documented downgrade), no 5xx
    expect((await get(state.token, '/api/v1/me/entitlements')).status).toBe(200);
    const target = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,'t','PHONE','verified','{}'::jsonb,NOW())`, [target, state.user.id]);
    const caseId = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [caseId, state.user.id, target]);
    const res = await request(app).post(`/api/v1/recovery/cases/${caseId}/lost-mode`).set('Authorization', `Bearer ${state.token}`).send({});
    expect(res.status).toBeLessThan(500);
    state.degradedStatus = res.status;
  });

  it('down 20261121: drops the session device binding; device registration still works', async () => {
    await db.query(sql('rollback', DOWN['20261121']));
    expect(await hasColumn('auth_sessions', 'device_id')).toBe(false);
    const res = await request(app).post('/api/v1/devices/register-mobile').set('Authorization', `Bearer ${state.token}`).field('metadata', JSON.stringify({platform: 'android', ownershipConfirmed: true, serialNumber: 'SNROLLBACK1', installationId: 'inst-rb-1', deviceFingerprint: 'fp-rb-1'}));
    expect(res.status).toBeLessThan(500);
    expect([200, 201]).toContain(res.status);
  });

  it('no existing business data was lost: users, sessions and devices are untouched by the whole rollback', async () => {
    expect(await count('SELECT count(*)::int c FROM users')).toBe(state.before.users);
    expect(await count('SELECT count(*)::int c FROM auth_sessions')).toBe(state.before.sessions);
    expect(await count('SELECT count(*)::int c FROM devices')).toBeGreaterThanOrEqual(state.before.devices);
  });

  it('down scripts are re-runnable on an already rolled-back database (no error)', async () => {
    for (const k of ['20261124', '20261123', '20261122', '20261121']) await db.query(sql('rollback', DOWN[k]));
  });

  it('roll forward: the original migrations re-apply cleanly, twice, and the new features work again', async () => {
    for (let pass = 0; pass < 2; pass++) for (const f of UP) await db.query(sql('migrations', f));
    for (const t of ['device_keys', 'device_challenges', 'admin_bootstrap_requests', 'admin_bootstrap_approvals', 'admin_bootstrap_state', 'revoked_tokens']) expect(await exists(t)).toBe(true);
    for (const c of ['device_id', 'binding_strength', 'client_kind']) expect(await hasColumn('auth_sessions', c)).toBe(true);
    // the old session survived rollback (as an unbound, no-client-kind legacy session): it still works, and token revocation is back
    expect((await get(state.token, '/api/v1/me/entitlements')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/tokens/revoke-current').set('Authorization', `Bearer ${state.token}`).send({})).status).toBe(200);
    expect((await get(state.token, '/api/v1/me/entitlements')).status).toBe(401);
    // the bootstrap audit trail was intentionally destroyed by the flagged rollback; the singleton is gone, so it could run again
    expect(await count('SELECT count(*)::int c FROM admin_bootstrap_state')).toBe(0);
  });
});

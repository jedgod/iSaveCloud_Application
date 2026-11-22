/**
 * H2.2: risk-based step-up on sensitive account actions (account deletion/export, revoking other sessions, location-history erase).
 * Scratch database only; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('session risk step-up (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  async function createUser({stepUpAgoSeconds = 10, sessionIp = null, userAgent = null, mfa = false, mfaVerifiedAgoSeconds = null, reuse = false, createdAgoHours = 0} = {}) {
    const id = crypto.randomUUID();
    const email = `r-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Risk User',TRUE,'USER','pro','pro','active',25,3,TRUE)`,
      [id, email],
    );
    if (mfa) {
      await db.query(`INSERT INTO user_mfa_settings (user_id, enabled, method, enrolled_at) VALUES ($1, TRUE, 'TOTP', NOW())`, [id]);
    }
    const sid = crypto.randomUUID();
    const ago = s => (s == null ? null : new Date(Date.now() - s * 1000));
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at,ip_address,user_agent,reuse_detected_at,created_at)
       VALUES($1,$2,'x',$3,$4,$5,$6,$7,$8,$9,$10)`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), ago(stepUpAgoSeconds), ago(mfaVerifiedAgoSeconds), sessionIp, userAgent, reuse ? new Date() : null, new Date(Date.now() - createdAgoHours * 3600 * 1000)],
    );
    return {id, email, sid, token: signAccessToken({sub: id, email, sid})};
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});
  const audit = async userId => (await db.query(`SELECT action, metadata FROM device_audit_logs WHERE "userId"=$1 AND action='SENSITIVE_ACTION_AUTHORIZED'`, [userId])).rows;
  const alive = async id => (await db.query(`SELECT account_deleted_at FROM users WHERE id=$1`, [id])).rows[0].account_deleted_at === null;
  // The request reaches the handler's own validation (400) only if the guard let it through; the handler does nothing destructive without "DELETE".
  const probeDelete = u => as(u, 'delete', '/api/account').send({confirmation: 'nope'});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_session_risk_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-session-risk'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    await applyRepoMigrations(db);
    const {initializeDatabase} = require('../src/db');
    const authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require('../src/services/ownership-documents').ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
    app = require('../src/index').buildApp();
  }, 180000);

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  test('account deletion needs a recent step-up; without one nothing is deleted', async () => {
    const u = await createUser({stepUpAgoSeconds: 3600});
    const response = await as(u, 'delete', '/api/account').send({confirmation: 'DELETE'});
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('STEP_UP_REQUIRED');
    expect(await alive(u.id)).toBe(true);
    expect(await audit(u.id)).toHaveLength(0);
  });

  test('a never-stepped-up session is refused', async () => {
    const u = await createUser({stepUpAgoSeconds: null});
    expect((await probeDelete(u)).status).toBe(403);
  });

  test('with a recent step-up the guard passes and the authorization is audited', async () => {
    const u = await createUser({stepUpAgoSeconds: 10});
    const response = await probeDelete(u);
    expect(response.status).toBe(400); // reached the handler (confirmation missing), nothing deleted
    expect(await alive(u.id)).toBe(true);
    const rows = await audit(u.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({action: 'account.delete', verdict: 'step_up'});
  });

  test('an MFA account cannot use a password-only step-up', async () => {
    const u = await createUser({stepUpAgoSeconds: 10, mfa: true, mfaVerifiedAgoSeconds: null});
    expect((await probeDelete(u)).status).toBe(403);
    const ok = await createUser({stepUpAgoSeconds: 10, mfa: true, mfaVerifiedAgoSeconds: 10});
    expect((await probeDelete(ok)).status).toBe(400);
  });

  test('changed request context (session IP differs) demands a fresh step-up, not the normal 5 minute window', async () => {
    const changed = await createUser({stepUpAgoSeconds: 120, sessionIp: '203.0.113.9'});
    const refused = await probeDelete(changed);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('STEP_UP_REQUIRED');
    const fresh = await createUser({stepUpAgoSeconds: 5, sessionIp: '203.0.113.9'});
    expect((await probeDelete(fresh)).status).toBe(400);
  });

  test('an old session demands a fresh step-up', async () => {
    const u = await createUser({stepUpAgoSeconds: 120, createdAgoHours: 13});
    expect((await probeDelete(u)).status).toBe(403);
    const fresh = await createUser({stepUpAgoSeconds: 5, createdAgoHours: 13});
    expect((await probeDelete(fresh)).status).toBe(400);
  });

  test('a session flagged for refresh-token reuse is denied outright, even with a fresh step-up', async () => {
    const u = await createUser({stepUpAgoSeconds: 1, reuse: true});
    const response = await probeDelete(u);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('FORBIDDEN');
  });

  test('fails closed when the authorization cannot be audited: 503 and nothing happens', async () => {
    const u = await createUser({stepUpAgoSeconds: 5});
    const original = db.query.bind(db);
    jest.spyOn(db, 'query').mockImplementation((sql, ...rest) =>
      typeof sql === 'string' && sql.includes('SENSITIVE_ACTION_AUTHORIZED') ? Promise.reject(new Error('audit store down')) : original(sql, ...rest));
    const response = await as(u, 'delete', '/api/account').send({confirmation: 'DELETE'});
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toMatch(/audit store down/);
    expect(await alive(u.id)).toBe(true);
  });

  test('fails closed when the risk lookup itself fails', async () => {
    const u = await createUser({stepUpAgoSeconds: 5});
    const original = db.query.bind(db);
    jest.spyOn(db, 'query').mockImplementation((sql, ...rest) =>
      typeof sql === 'string' && sql.includes('reuse_detected_at, expires_at') ? Promise.reject(new Error('boom')) : original(sql, ...rest));
    const response = await as(u, 'delete', '/api/account').send({confirmation: 'DELETE'});
    expect(response.status).toBe(503);
    expect(await alive(u.id)).toBe(true);
  });

  test('data export, other-session revocation, deletion request and location erase all require step-up', async () => {
    const u = await createUser({stepUpAgoSeconds: 3600});
    const other = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'x',$3,$4)`, [other, u.id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    for (const [method, path] of [['get', '/api/account/export'], ['delete', '/api/account/sessions'], ['post', '/api/account/deletion/request'], ['delete', '/api/account/location-history']]) {
      const response = await as(u, method, path).send({});
      expect([method, path, response.status, response.body.code]).toEqual([method, path, 403, 'STEP_UP_REQUIRED']);
    }
    const left = await db.query(`SELECT revoked_at FROM auth_sessions WHERE id=$1`, [other]);
    expect(left.rows[0].revoked_at).toBeNull();
  });

  test('an unregistered action name is rejected at route-definition time', () => {
    const {requireSensitiveAction} = require('../src/security/session-risk');
    expect(() => requireSensitiveAction('made.up')).toThrow();
  });

  test('unauthenticated requests never reach the risk layer', async () => {
    expect((await request(app).delete('/api/account').send({confirmation: 'DELETE'})).status).toBe(401);
  });
});

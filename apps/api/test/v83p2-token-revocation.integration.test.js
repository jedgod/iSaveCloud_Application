/**
 * v8.3 phase 2: token-specific revocation (jti deny-list). Scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('token revocation (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let jwt;
  let revocation;

  async function createUser(role = 'USER') {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan_id,subscription_status) VALUES ($1,$2,'T',TRUE,$3,'pro','active')`, [id, email, role]);
    return {id, email};
  }
  async function createSession(user, {stepUp = true} = {}) {
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,client_kind) VALUES($1,$2,'x',$3,$4,$5,'web')`, [sid, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null]);
    return sid;
  }
  const mint = (user, sid) => jwt.signAccessToken({sub: user.id, email: user.email, sid});
  const probe = token => request(app).get('/api/v1/me/entitlements').set('Authorization', `Bearer ${token}`);
  const jtiOf = token => jwt.verifyAccessToken(token).jti;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_tokens_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const installed = await require('./helpers/schema-install').installSchema(pool);
    await pool.end();
    db = installed.appPool;
    jwt = require('../src/middleware/auth');
    revocation = require('../src/lib/token-revocation');
    app = require('../src/index').buildApp();
  }, 240000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  it('every token carries a unique jti', async () => {
    const user = await createUser();
    const sid = await createSession(user);
    const a = jtiOf(mint(user, sid));
    const b = jtiOf(mint(user, sid));
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });

  it('a user can revoke the token in hand: only that token dies, its sibling and the session survive', async () => {
    const user = await createUser();
    const sid = await createSession(user);
    const tokenA = mint(user, sid);
    const tokenB = mint(user, sid);
    expect((await probe(tokenA)).status).toBe(200);
    expect((await probe(tokenB)).status).toBe(200);

    const res = await request(app).post('/api/v1/auth/tokens/revoke-current').set('Authorization', `Bearer ${tokenA}`).send({});
    expect(res.status).toBe(200);
    expect(res.body.revoked).toBe(true);

    const dead = await probe(tokenA);
    expect(dead.status).toBe(401);
    expect(dead.body.error).toBe('Session is no longer active');
    expect((await probe(tokenB)).status).toBe(200); // another token of the same session
    expect((await db.query('SELECT revoked_at FROM auth_sessions WHERE id=$1', [sid])).rows[0].revoked_at).toBeNull(); // session intact

    // the deny-list row expires with the token
    const row = (await db.query('SELECT expires_at FROM revoked_tokens WHERE jti=$1', [jtiOf(tokenA)])).rows[0];
    const exp = jwt.verifyAccessToken(tokenA).exp;
    expect(Math.abs(new Date(row.expires_at).getTime() / 1000 - (exp + 60))).toBeLessThan(5);
  });

  it('revocation is idempotent and rejects malformed token ids', async () => {
    const user = await createUser();
    const jti = crypto.randomUUID();
    expect((await revocation.revokeToken(db, {jti, userId: user.id})).revoked).toBe(true);
    expect((await revocation.revokeToken(db, {jti, userId: user.id})).revoked).toBe(false);
    for (const bad of [undefined, '', 'short', 'x'.repeat(200), "a'; DROP TABLE users;--", {}]) {
      await expect(revocation.revokeToken(db, {jti: bad})).rejects.toMatchObject({status: 400});
    }
  });

  it('tokens issued before jti existed keep working and are not individually revocable (end the session instead)', async () => {
    const user = await createUser();
    const sid = await createSession(user);
    const body = Buffer.from(JSON.stringify({sub: user.id, email: user.email, sid, exp: Math.floor(Date.now() / 1000) + 600})).toString('base64url');
    const legacy = `${body}.${crypto.createHmac('sha256', process.env.JWT_SECRET).update(body).digest('base64url')}`;
    expect((await probe(legacy)).status).toBe(200);
    const res = await request(app).post('/api/v1/auth/tokens/revoke-current').set('Authorization', `Bearer ${legacy}`).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TOKEN_NOT_REVOCABLE');
  });

  describe('administrator revocation (incident response)', () => {
    const adminRevoke = (token, body) => request(app).post('/api/v1/operations/tokens/revoke').set('Authorization', `Bearer ${token}`).send(body);

    it('needs an administrator with fresh step-up and a written reason; revokes exactly the named token; is audited', async () => {
      const victim = await createUser();
      const victimSid = await createSession(victim);
      const stolen = mint(victim, victimSid);
      const other = mint(victim, victimSid);

      const staff = await createUser('STAFF');
      expect((await adminRevoke(mint(staff, await createSession(staff)), {jti: jtiOf(stolen), reason: 'stolen token reported by the owner'})).status).toBe(403);
      const admin = await createUser('ADMIN');
      const stale = mint(admin, await createSession(admin, {stepUp: false}));
      expect((await adminRevoke(stale, {jti: jtiOf(stolen), reason: 'stolen token reported by the owner'})).body.code).toBe('STEP_UP_REQUIRED');

      const adminToken = mint(admin, await createSession(admin));
      expect((await adminRevoke(adminToken, {jti: jtiOf(stolen)})).status).toBe(400); // no reason
      expect((await adminRevoke(adminToken, {jti: 'not a jti!', reason: 'stolen token reported by the owner'})).status).toBe(400);
      expect((await probe(stolen)).status).toBe(200); // nothing happened yet

      const ok = await adminRevoke(adminToken, {jti: jtiOf(stolen), userId: victim.id, reason: 'stolen token reported by the owner'});
      expect(ok.status).toBe(201);
      expect(ok.body.revoked).toBe(true);
      expect((await probe(stolen)).status).toBe(401);
      expect((await probe(other)).status).toBe(200);
      const audit = (await db.query(`SELECT detail FROM operations_audit WHERE action='Access token revoked'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].detail).toMatchObject({userId: victim.id, newlyRevoked: true});
    });
  });

  it('before the deny-list table exists, authentication keeps working (deploy order is safe)', async () => {
    const user = await createUser();
    const token = mint(user, await createSession(user));
    await db.query('ALTER TABLE revoked_tokens RENAME TO revoked_tokens_hidden');
    try {
      expect((await probe(token)).status).toBe(200);
      const res = await request(app).post('/api/v1/auth/tokens/revoke-current').set('Authorization', `Bearer ${token}`).send({});
      expect(res.status).toBe(503); // honest "not available yet", not a 500
    } finally {
      await db.query('ALTER TABLE revoked_tokens_hidden RENAME TO revoked_tokens');
    }
  });

  it('purging removes only rows for tokens that have expired anyway', async () => {
    const live = crypto.randomUUID();
    const dead = crypto.randomUUID();
    await revocation.revokeToken(db, {jti: live});
    await revocation.revokeToken(db, {jti: dead, expiresAt: new Date(Date.now() - 3600 * 1000)});
    const result = await revocation.purgeExpiredRevokedTokens(db);
    expect(result.purged).toBeGreaterThanOrEqual(1);
    expect((await db.query('SELECT 1 FROM revoked_tokens WHERE jti=$1', [live])).rowCount).toBe(1);
    expect((await db.query('SELECT 1 FROM revoked_tokens WHERE jti=$1', [dead])).rowCount).toBe(0);
  });
});

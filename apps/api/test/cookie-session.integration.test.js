/**
 * H2.2: HttpOnly-cookie session mode for browser clients (Expo web) with CSRF/origin protection.
 * Scratch database only; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

const ORIGIN = 'http://localhost:3810';
const PASSWORD = 'Correct-Horse-Battery-Staple-1!';

describeDb('cookie session mode (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let authModule;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `c-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file, password_hash)
       VALUES ($1,$2,'Cookie User',TRUE,'USER','pro','pro','active',25,3,TRUE,$3)`,
      [id, email, await authModule.hashPassword(PASSWORD)],
    );
    return {id, email};
  }
  const cookieHeaders = (extra = {}) => ({'X-Session-Mode': 'cookie', Origin: ORIGIN, ...extra});
  const login = (email, headers = cookieHeaders()) => request(app).post('/api/auth/login').set(headers).send({email, password: PASSWORD});
  const setCookies = res => [].concat(res.headers['set-cookie'] || []);
  const cookieValue = res => {
    const line = setCookies(res).find(c => /^(__Secure-)?isc_rt=/.test(c));
    return line ? line.split(';')[0] : null;
  };
  const sessionCount = async userId => (await db.query(`SELECT count(*)::int c FROM auth_sessions WHERE "userId"=$1 AND revoked_at IS NULL`, [userId])).rows[0].c;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_cookie_session_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-cookie-session', REFRESH_TOKEN_PEPPER: process.env.REFRESH_TOKEN_PEPPER || 'p'.repeat(40)});
    ({pool: db} = require('../src/db'));
    await applyRepoMigrations(db);
    const {initializeDatabase} = require('../src/db');
    authModule = require('../src/routes/auth');
    await initializeDatabase();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
    await require('../src/services/ownership-documents').ensureOwnershipDocumentSchema(db);
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`);
    await applyDbMigrations(db, {skip: ['2026_billing_revenuecat.sql']});
    await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS trust_status TEXT`);
    await addUpdatedAtDefaults(db);
  }, 180000);

  beforeEach(() => {
    app = require('../src/index').buildApp(); // fresh in-memory rate-limit buckets
  });
  afterEach(() => {
    delete process.env.WEB_SESSION_COOKIE_SECURE;
  });
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  test('login in cookie mode: refresh token only in an HttpOnly SameSite=Strict cookie, never in the body', async () => {
    const u = await createUser();
    const res = await login(u.email);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.csrfToken).toBeTruthy();
    expect(res.body.sessionMode).toBe('cookie');
    expect(res.body.refreshToken).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(/refreshToken"\s*:\s*"/);

    const line = setCookies(res).find(c => c.startsWith('isc_rt='));
    expect(line).toBeTruthy();
    expect(line).toMatch(/;\s*HttpOnly/i);
    expect(line).toMatch(/;\s*SameSite=Strict/i);
    expect(line).toMatch(/;\s*Path=\/api(;|$)/);
    expect(line).toMatch(/;\s*Max-Age=\d+/);
    expect(res.headers['cache-control']).toMatch(/no-store/);

    // the token inside the cookie is real: it is not present in anything the page can read
    const decoded = JSON.parse(Buffer.from(line.split(';')[0].split('=')[1], 'base64url').toString());
    expect(decoded.r.length).toBeGreaterThan(20);
    expect(JSON.stringify(res.body)).not.toContain(decoded.r);
  });

  test('Secure and the __Secure- prefix are applied when configured (production)', async () => {
    process.env.WEB_SESSION_COOKIE_SECURE = 'true';
    const u = await createUser();
    const res = await login(u.email);
    const line = setCookies(res).find(c => c.startsWith('__Secure-isc_rt='));
    expect(line).toBeTruthy();
    expect(line).toMatch(/;\s*Secure/i);
    expect(line).toMatch(/;\s*HttpOnly/i);
  });

  test('native clients (no mode header) are unchanged: refresh token in the body, no cookie', async () => {
    const u = await createUser();
    const res = await request(app).post('/api/auth/login').send({email: u.email, password: PASSWORD});
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBeTruthy();
    expect(setCookies(res)).toHaveLength(0);
  });

  test('the cookie-mode access token works as a Bearer token', async () => {
    const u = await createUser();
    const res = await login(u.email);
    const sessions = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(sessions.status).toBe(200);
  });

  test('cross-site or missing Origin is refused before anything happens (login CSRF)', async () => {
    const u = await createUser();
    // a foreign Origin is stopped by CORS itself (FORBIDDEN); a missing Origin by the cookie-mode origin check (CSRF_ORIGIN)
    for (const [headers, code] of [[{'X-Session-Mode': 'cookie', Origin: 'https://evil.example'}, 'FORBIDDEN'], [{'X-Session-Mode': 'cookie'}, 'CSRF_ORIGIN']]) {
      const res = await login(u.email, headers);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe(code);
      expect(setCookies(res)).toHaveLength(0);
    }
    expect(await sessionCount(u.id)).toBe(0);
  });

  test('refresh from the cookie rotates it, returns a new access token and CSRF token, and never returns the refresh token', async () => {
    const u = await createUser();
    const first = await login(u.email);
    const cookie1 = cookieValue(first);
    const res = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: cookie1})).send({});
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.csrfToken).toBe(first.body.csrfToken); // bound to the session, stable across rotation
    expect(res.body.refreshToken).toBeUndefined();
    const cookie2 = cookieValue(res);
    expect(cookie2).toBeTruthy();
    expect(cookie2).not.toBe(cookie1);
  });

  test('replaying the rotated-out cookie is refused, revokes the session family and clears the cookie', async () => {
    const u = await createUser();
    const first = await login(u.email);
    const cookie1 = cookieValue(first);
    const second = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: cookie1})).send({});
    const cookie2 = cookieValue(second);
    const replay = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: cookie1})).send({});
    expect(replay.status).toBe(401);
    expect(setCookies(replay).some(c => /isc_rt=;/.test(c) && /Max-Age=0/.test(c))).toBe(true);
    const after = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: cookie2})).send({});
    expect(after.status).toBe(401); // family revoked
  });

  test('refresh reads only the cookie: body credentials are ignored, and a cookie without the mode header does not authenticate', async () => {
    const u = await createUser();
    const native = await request(app).post('/api/auth/login').send({email: u.email, password: PASSWORD});
    const noCookie = await request(app).post('/api/auth/refresh').set(cookieHeaders()).send({sessionId: native.body.sessionId, refreshToken: native.body.refreshToken});
    expect(noCookie.status).toBe(401);
    expect(cookieValue(noCookie)).toBeNull();

    const cookieSession = await login(u.email);
    const plain = await request(app).post('/api/auth/refresh').set({Origin: ORIGIN, Cookie: cookieValue(cookieSession)}).send({});
    expect(plain.status).toBe(400); // legacy mode wants body credentials; the cookie was not used
  });

  test('refresh from a foreign origin is refused even with a valid cookie', async () => {
    const u = await createUser();
    const first = await login(u.email);
    const res = await request(app).post('/api/auth/refresh').set({'X-Session-Mode': 'cookie', Origin: 'https://evil.example', Cookie: cookieValue(first)}).send({});
    expect(res.status).toBe(403);
    expect(res.body.accessToken).toBeUndefined();
  });

  test('logout needs the CSRF token: without it or with another session\'s token nothing is revoked', async () => {
    const u = await createUser();
    const a = await login(u.email);
    const b = await login(u.email);
    const cookieA = cookieValue(a);
    for (const headers of [cookieHeaders({Cookie: cookieA}), cookieHeaders({Cookie: cookieA, 'X-CSRF-Token': 'wrong'}), cookieHeaders({Cookie: cookieA, 'X-CSRF-Token': b.body.csrfToken})]) {
      const res = await request(app).post('/api/auth/web/logout').set(headers).send({});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_TOKEN');
    }
    expect(await sessionCount(u.id)).toBe(2);
    // foreign origin with the right token is still refused
    const forged = await request(app).post('/api/auth/web/logout').set({'X-Session-Mode': 'cookie', Origin: 'https://evil.example', Cookie: cookieA, 'X-CSRF-Token': a.body.csrfToken}).send({});
    expect(forged.status).toBe(403);
    expect(await sessionCount(u.id)).toBe(2);
  });

  test('logout with the CSRF token revokes the session, clears the cookie, and the old cookie no longer refreshes', async () => {
    const u = await createUser();
    const a = await login(u.email);
    const cookieA = cookieValue(a);
    const res = await request(app).post('/api/auth/web/logout').set(cookieHeaders({Cookie: cookieA, 'X-CSRF-Token': a.body.csrfToken})).send({});
    expect(res.status).toBe(200);
    expect(setCookies(res).some(c => /isc_rt=;/.test(c) && /Max-Age=0/.test(c))).toBe(true);
    expect(await sessionCount(u.id)).toBe(0);
    const refresh = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: cookieA})).send({});
    expect(refresh.status).toBe(401);
  });

  test('a tampered or malformed cookie is refused', async () => {
    const res = await request(app).post('/api/auth/refresh').set(cookieHeaders({Cookie: 'isc_rt=not-a-valid-value'})).send({});
    expect(res.status).toBe(401);
  });

  test('the v1 path behaves identically', async () => {
    const u = await createUser();
    const res = await request(app).post('/api/v1/auth/login').set(cookieHeaders()).send({email: u.email, password: PASSWORD});
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBeUndefined();
    expect(cookieValue(res)).toBeTruthy();
  });

  test('CORS preflight allows the new headers for an allowed origin only', async () => {
    const ok = await request(app).options('/api/auth/refresh').set({Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-session-mode,x-csrf-token'});
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    expect(ok.headers['access-control-allow-headers'].toLowerCase()).toContain('x-session-mode');
    const bad = await request(app).options('/api/auth/refresh').set({Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST'});
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});

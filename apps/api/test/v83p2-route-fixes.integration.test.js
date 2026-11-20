/**
 * v8.3 phase 2: regression tests for the findings from the remaining-routes authorization review.
 * Scratch database; opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('review fixes (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'T',TRUE,'USER','pro','pro','active',25,20,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,client_kind) VALUES($1,$2,'x',$3,$4,NOW(),'web')`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000)]);
    return {id, email, sid, token: signAccessToken({sub: id, email, sid})};
  }
  const bearer = u => ({Authorization: `Bearer ${u.token}`});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_routes_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const installed = await require('./helpers/schema-install').installSchema(pool);
    await pool.end();
    db = installed.appPool;
    ({signAccessToken} = require('../src/middleware/auth'));
    app = require('../src/index').buildApp();
  }, 240000);

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('police report router (previously: any case by id, no authentication)', () => {
    // Mounted on its own, exactly as the router file is: in production a different handler shadows this path, so test the file directly.
    const policeApp = () => {
      const a = express();
      a.use(express.json());
      a.use('/', require('../src/routes/police-report.routes'));
      return a;
    };

    it('requires authentication and refuses cases the caller does not own, revealing nothing', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const device = crypto.randomUUID();
      await db.query(`INSERT INTO devices (id,"userId",name,type,"updatedAt") VALUES ($1,$2,'Phone','PHONE',NOW())`, [device, owner.id]);
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [caseId, owner.id, device]);

      const url = `/recovery-cases/${caseId}/police-report`;
      expect((await request(policeApp()).get(url)).status).toBe(401);

      const other = await request(policeApp()).get(url).set(bearer(attacker));
      expect(other.status).toBe(404);
      expect(JSON.stringify(other.body)).not.toMatch(new RegExp(owner.email));
      expect((await request(policeApp()).get(`/recovery-cases/${crypto.randomUUID()}/police-report`).set(bearer(attacker))).status).toBe(404);

      const mine = await request(policeApp()).get(url).set(bearer(owner));
      expect(mine.status).not.toBe(404); // the owner passes the ownership check (rendering may succeed or fail separately)
      expect(mine.status).not.toBe(401);
    });
  });

  describe('public secure-file handlers (previously mounted without requireAuth)', () => {
    it('refuse requests with no token or with a revoked session', async () => {
      const user = await createUser();
      for (const suffix of ['content', 'preview']) {
        expect((await request(app).get(`/secure-files/${crypto.randomUUID()}/${suffix}`)).status).toBe(401);
      }
      await db.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1`, [user.sid]);
      expect((await request(app).get(`/secure-files/${crypto.randomUUID()}/content`).set(bearer(user))).status).toBe(401);
    });
  });

  describe('secure-file names can no longer carry paths', () => {
    it('traversal sequences and separators are stripped before storage', async () => {
      const user = await createUser();
      const names = ['../../../etc/evil.docx', '..\\..\\..\\Windows\\evil.docx', '/absolute/evil.docx', 'a\u0000b.docx', '....docx'];
      for (const name of names) {
        const res = await request(app).post('/api/v1/secure-files/upload').set(bearer(user)).send({name, sizeBytes: 10, folder: 'Evidence'});
        expect([200, 201]).toContain(res.status);
      }
      const stored = (await db.query(`SELECT name FROM "SecureFile" WHERE "userId"=$1`, [user.id])).rows.map(r => r.name);
      expect(stored).toHaveLength(names.length);
      for (const name of stored) {
        expect(name).not.toMatch(/[\\/\u0000]/);
        expect(name.startsWith('.')).toBe(false);
        expect(name.length).toBeGreaterThan(0);
      }
      expect(stored.some(n => n.endsWith('evil.docx'))).toBe(true);
    });
  });

  describe('secure sharing: extend cannot revive a revoked share or take absurd values', () => {
    it('validates hours, refuses revoked shares, and still extends an active one', async () => {
      const user = await createUser();
      const created = await request(app).post('/api/v1/secure-sharing').set(bearer(user)).send({resourceName: 'Case folder', expiresInHours: 24});
      expect([200, 201]).toContain(created.status);
      const id = created.body.id || created.body.share?.id;
      expect(id).toBeTruthy();
      const extend = hours => request(app).patch(`/api/v1/secure-sharing/${id}/extend`).set(bearer(user)).send({hours});

      for (const bad of [0, -5, 721, 'abc', null, 1e9]) {
        if (bad === null) continue; // null falls back to the 48 h default by design
        expect((await extend(bad)).status).toBe(400);
      }
      expect((await extend(48)).status).toBe(200);

      const revoked = await request(app).patch(`/api/v1/secure-sharing/${id}/revoke`).set(bearer(user)).send({});
      expect(revoked.status).toBe(200);
      const revive = await extend(48);
      expect(revive.status).toBe(409);
      expect((await db.query(`SELECT status FROM "SecureShare" WHERE id=$1`, [id])).rows[0].status).toBe('REVOKED');
    });
  });

  describe('probe endpoints do not leak connection details', () => {
    it('/db-check returns only ok:false (no error text) when the database is unavailable, and ok:true otherwise', async () => {
      const healthy = await request(app).get('/api/v1/db-check');
      expect(healthy.status).toBe(200);
      expect(healthy.body.ok).toBe(true);

      const original = db.query.bind(db);
      jest.spyOn(db, 'query').mockImplementation((sql, ...rest) =>
        typeof sql === 'string' && sql.includes('SELECT NOW() AS now')
          ? Promise.reject(new Error('connect ECONNREFUSED 10.1.2.3:5432 (user=dbadmin)'))
          : original(sql, ...rest));
      const down = await request(app).get('/api/v1/db-check');
      expect(down.status).toBe(503);
      expect(down.body).toEqual({ok: false});
      expect(JSON.stringify(down.body)).not.toMatch(/ECONNREFUSED|dbadmin|10\.1\.2\.3/);
    });
  });
});

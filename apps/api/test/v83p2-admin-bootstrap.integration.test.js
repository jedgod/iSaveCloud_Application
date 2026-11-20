/**
 * v8.3 phase 2: first Super Admin bootstrap (two-person approval, single use). Scratch database; opt in with RUN_DB_TESTS=1.
 * The completion record is a one-time singleton, so tests run in a deliberate order: refusals first, completion last.
 */
const crypto = require('crypto');
const path = require('path');
const {spawnSync} = require('child_process');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('Super Admin bootstrap (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let lib;

  async function createUser({role = 'USER', verified = true, suspended = false, email} = {}) {
    const id = crypto.randomUUID();
    const mail = email || `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan_id,subscription_status,operations_suspended) VALUES ($1,$2,'T',$3,$4,'pro','active',$5)`, [id, mail, verified, role, suspended]);
    return {id, email: mail};
  }
  async function createSession(user, {mfaAgeSeconds = 5, stepUp = true} = {}) {
    const sid = crypto.randomUUID();
    const mfa = mfaAgeSeconds === null ? null : new Date(Date.now() - mfaAgeSeconds * 1000);
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at,client_kind) VALUES($1,$2,'x',$3,$4,$5,$6,'web')`,
      [sid, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null, mfa],
    );
    return sid;
  }
  const approve = (user, sid, requestId) =>
    request(app).post(`/api/v1/operations/bootstrap/requests/${requestId}/approve`).set('Authorization', `Bearer ${signAccessToken({sub: user.id, email: user.email, sid})}`).send({});
  const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].c;
  const role = async id => (await db.query('SELECT role FROM users WHERE id=$1', [id])).rows[0].role;
  const newRequest = (target, reason = 'Initial platform owner; no Super Admin exists yet') => lib.createBootstrapRequest(db, {targetEmail: target.email, reason, requestedBy: 'jest@host'});
  const reject = async (promise, code) => {
    await expect(promise).rejects.toMatchObject({code});
  };
  const resetRequests = async () => {
    // Requests are never deleted; expire any pending one so the next scenario can open a fresh request.
    await db.query(`UPDATE admin_bootstrap_requests SET status='EXPIRED' WHERE status='PENDING'`);
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_bootstrap_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const installed = await require('./helpers/schema-install').installSchema(pool);
    // The app adds these users columns lazily at runtime (requireAuth / operations schema); create them as the app does.
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_suspended BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS account_deleted_at TIMESTAMP`);
    await pool.end();
    db = installed.appPool;
    ({signAccessToken} = require('../src/middleware/auth'));
    lib = require('../src/lib/admin-bootstrap');
    app = require('../src/index').buildApp();
  }, 240000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  // ------------------------------------------------------------------ requests
  describe('creating a request (CLI side)', () => {
    afterEach(resetRequests);

    it('needs a real reason, an existing, verified, active target, and only one open request at a time', async () => {
      const target = await createUser();
      await reject(lib.createBootstrapRequest(db, {targetEmail: target.email, reason: 'short', requestedBy: 'x'}), 'REASON_REQUIRED');
      await reject(newRequest({email: 'nobody@example.com'}), 'TARGET_NOT_FOUND');
      const unverified = await createUser({verified: false});
      await reject(newRequest(unverified), 'TARGET_NOT_VERIFIED');
      const suspended = await createUser({suspended: true});
      await reject(newRequest(suspended), 'TARGET_SUSPENDED');

      const created = await newRequest(target);
      expect(created.requestId).toBeTruthy();
      await reject(newRequest(target), 'REQUEST_PENDING');
      expect(await count(`SELECT count(*)::int c FROM admin_bootstrap_requests WHERE status='PENDING'`)).toBe(1);
    });

    it('requests are tamper-resistant: no deleting, no rewriting the target or reason', async () => {
      const target = await createUser();
      const {requestId} = await newRequest(target);
      await expect(db.query(`DELETE FROM admin_bootstrap_requests WHERE id=$1`, [requestId])).rejects.toThrow(/cannot be deleted/);
      await expect(db.query(`UPDATE admin_bootstrap_requests SET target_user_id='someone-else' WHERE id=$1`, [requestId])).rejects.toThrow(/immutable/);
      await expect(db.query(`UPDATE admin_bootstrap_requests SET reason='rewritten' WHERE id=$1`, [requestId])).rejects.toThrow(/immutable/);
    });
  });

  // ------------------------------------------------------------------ approvals via the API
  describe('approvals (server-side, with fresh MFA)', () => {
    afterEach(resetRequests);

    it('only an active Administrator with fresh MFA on that session can approve', async () => {
      const target = await createUser();
      const {requestId} = await newRequest(target);
      const staff = await createUser({role: 'STAFF'});
      const customer = await createUser();
      expect((await approve(staff, await createSession(staff), requestId)).status).toBe(403); // not an administrator
      expect((await approve(customer, await createSession(customer), requestId)).status).toBe(403);

      const admin = await createUser({role: 'ADMIN'});
      const noMfa = await approve(admin, await createSession(admin, {mfaAgeSeconds: null}), requestId);
      expect(noMfa.status).toBe(403);
      expect(noMfa.body.error).toMatch(/multi-factor/i);
      const staleMfa = await approve(admin, await createSession(admin, {mfaAgeSeconds: 3600}), requestId);
      expect(staleMfa.status).toBe(403);
      const staleStepUp = await approve(admin, await createSession(admin, {stepUp: false}), requestId);
      expect(staleStepUp.body.code).toBe('STEP_UP_REQUIRED');
      expect(await count(`SELECT count(*)::int c FROM admin_bootstrap_approvals WHERE request_id=$1`, [requestId])).toBe(0);

      const ok = await approve(admin, await createSession(admin), requestId);
      expect(ok.status).toBe(201);
      expect(ok.body.approvalRef).toMatch(/^BSA-[0-9A-F]{12}$/);
      const stored = (await db.query(`SELECT approver_role, mfa_verified_at, session_id FROM admin_bootstrap_approvals WHERE request_id=$1`, [requestId])).rows[0];
      expect(stored.approver_role).toBe('ADMIN');
      expect(stored.mfa_verified_at).toBeTruthy(); // recorded from the session row, not supplied by the caller
    });

    it('the target cannot approve itself, one administrator counts once, unknown requests are 404', async () => {
      const targetAdmin = await createUser({role: 'ADMIN'});
      const {requestId} = await newRequest(targetAdmin);
      const self = await approve(targetAdmin, await createSession(targetAdmin), requestId);
      expect(self.status).toBe(403);
      expect(self.body.error).toMatch(/cannot approve its own/i);

      const admin = await createUser({role: 'ADMIN'});
      expect((await approve(admin, await createSession(admin), requestId)).status).toBe(201);
      const twice = await approve(admin, await createSession(admin), requestId);
      expect(twice.status).toBe(409);
      expect(await count(`SELECT count(*)::int c FROM admin_bootstrap_approvals WHERE request_id=$1`, [requestId])).toBe(1);

      expect((await approve(admin, await createSession(admin), crypto.randomUUID())).status).toBe(404);
    });

    it('approvals are append-only', async () => {
      const target = await createUser();
      const {requestId} = await newRequest(target);
      const admin = await createUser({role: 'ADMIN'});
      await approve(admin, await createSession(admin), requestId);
      await expect(db.query(`DELETE FROM admin_bootstrap_approvals WHERE request_id=$1`, [requestId])).rejects.toThrow(/append-only/);
      await expect(db.query(`UPDATE admin_bootstrap_approvals SET approver_user_id='x' WHERE request_id=$1`, [requestId])).rejects.toThrow(/append-only/);
    });

    it('open requests are listed for administrators only', async () => {
      const target = await createUser();
      await newRequest(target);
      const admin = await createUser({role: 'ADMIN'});
      const staff = await createUser({role: 'STAFF'});
      const list = await request(app).get('/api/v1/operations/bootstrap/requests').set('Authorization', `Bearer ${signAccessToken({sub: admin.id, email: admin.email, sid: await createSession(admin)})}`);
      expect(list.status).toBe(200);
      expect(list.body.requests).toHaveLength(1);
      expect(list.body.requests[0]).toHaveProperty('approvals', 0);
      const denied = await request(app).get('/api/v1/operations/bootstrap/requests').set('Authorization', `Bearer ${signAccessToken({sub: staff.id, email: staff.email, sid: await createSession(staff)})}`);
      expect(denied.status).toBe(403);
    });
  });

  // ------------------------------------------------------------------ execution refusals
  describe('execution re-validates everything from the database', () => {
    afterEach(resetRequests);
    const approvedRequest = async (target, admins) => {
      const {requestId} = await newRequest(target);
      for (const admin of admins) expect((await approve(admin, await createSession(admin), requestId)).status).toBe(201);
      return requestId;
    };

    it('one approval is not enough; two are, and a dry run changes nothing', async () => {
      const target = await createUser();
      const a1 = await createUser({role: 'ADMIN'});
      const a2 = await createUser({role: 'ADMIN'});
      const requestId = await approvedRequest(target, [a1]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'INSUFFICIENT_APPROVALS');
      await approve(a2, await createSession(a2), requestId);
      const dry = await lib.executeBootstrap(db, {requestId, dryRun: true});
      expect(dry.status).toBe('dry_run');
      expect(dry.approvers).toHaveLength(2);
      expect(await role(target.id)).toBe('USER');
      expect(await count(`SELECT count(*)::int c FROM admin_bootstrap_state`)).toBe(0);
    });

    it('approvers who are demoted, suspended or removed after approving no longer count', async () => {
      const target = await createUser();
      const a1 = await createUser({role: 'ADMIN'});
      const a2 = await createUser({role: 'ADMIN'});
      const requestId = await approvedRequest(target, [a1, a2]);
      await db.query(`UPDATE users SET role='STAFF' WHERE id=$1`, [a2.id]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'INSUFFICIENT_APPROVALS');
      await db.query(`UPDATE users SET role='ADMIN', operations_suspended=TRUE WHERE id=$1`, [a2.id]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'INSUFFICIENT_APPROVALS');
      await db.query(`UPDATE users SET operations_suspended=FALSE, account_deleted_at=NOW() WHERE id=$1`, [a2.id]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'INSUFFICIENT_APPROVALS');
      expect(await role(target.id)).toBe('USER');
    });

    it('expired requests, vanished or ineligible targets, and unknown ids are refused', async () => {
      const target = await createUser();
      const a1 = await createUser({role: 'ADMIN'});
      const a2 = await createUser({role: 'ADMIN'});
      const requestId = await approvedRequest(target, [a1, a2]);
      await reject(lib.executeBootstrap(db, {requestId: crypto.randomUUID(), dryRun: true}), 'REQUEST_NOT_FOUND');
      await db.query(`UPDATE users SET operations_suspended=TRUE WHERE id=$1`, [target.id]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'TARGET_INELIGIBLE');
      await db.query(`UPDATE users SET operations_suspended=FALSE, account_deleted_at=NOW() WHERE id=$1`, [target.id]);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'TARGET_NOT_FOUND');
      await db.query(`UPDATE users SET account_deleted_at=NULL WHERE id=$1`, [target.id]);
      await db.query(`ALTER TABLE admin_bootstrap_requests DISABLE TRIGGER admin_bootstrap_requests_guard`);
      await db.query(`UPDATE admin_bootstrap_requests SET expires_at = NOW() - INTERVAL '1 minute' WHERE id=$1`, [requestId]);
      await db.query(`ALTER TABLE admin_bootstrap_requests ENABLE TRIGGER admin_bootstrap_requests_guard`);
      await reject(lib.executeBootstrap(db, {requestId, dryRun: true}), 'REQUEST_EXPIRED');
      await reject(approve(a1, await createSession(a1), requestId).then(r => Promise.reject(Object.assign(new Error('x'), {code: r.status === 404 ? 'NOT_OPEN' : 'OPEN'}))), 'NOT_OPEN');
    });
  });

  // ------------------------------------------------------------------ the CLI wrapper's guard rails
  describe('CLI environment guard rails', () => {
    const cli = (args, env = {}) => {
      const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/bootstrap-super-admin.js'), ...args], {
        encoding: 'utf8', timeout: 60000,
        env: {...process.env, ADMIN_BOOTSTRAP_ENABLED: undefined, ADMIN_BOOTSTRAP_ENVIRONMENT: undefined, ...env},
      });
      return {status: result.status, out: `${result.stdout}${result.stderr}`};
    };

    it('refuses unless explicitly enabled for a named environment, and the names must match', () => {
      expect(cli(['status', '--environment', 'staging'])).toMatchObject({status: 2});
      expect(cli(['status', '--environment', 'staging'], {ADMIN_BOOTSTRAP_ENABLED: 'true'}).out).toMatch(/ADMIN_BOOTSTRAP_ENVIRONMENT is not set/);
      const wrong = cli(['status', '--environment', 'production'], {ADMIN_BOOTSTRAP_ENABLED: 'true', ADMIN_BOOTSTRAP_ENVIRONMENT: 'staging'});
      expect(wrong.status).toBe(2);
      expect(wrong.out).toMatch(/--environment must equal/);
      expect(cli(['status'], {ADMIN_BOOTSTRAP_ENABLED: 'true', ADMIN_BOOTSTRAP_ENVIRONMENT: 'staging'}).status).toBe(2);
    });

    it('works only with the matching environment, never prints connection details, and ignores approval-like arguments', () => {
      const env = {ADMIN_BOOTSTRAP_ENABLED: 'true', ADMIN_BOOTSTRAP_ENVIRONMENT: 'staging'};
      const status = cli(['status', '--environment', 'staging'], env);
      expect(status.status).toBe(0);
      expect(status.out).toMatch(/completed: false/);
      expect(status.out).not.toContain(scratch.url);
      expect(status.out).not.toMatch(/postgres(ql)?:\/\//);
      // there is no flag that supplies approvals: an attempt is just an unknown request id
      const forged = cli(['execute', '--environment', 'staging', '--request', crypto.randomUUID(), '--approved-by', 'a,b', '--apply'], env);
      expect(forged.status).toBe(1);
      expect(forged.out).toMatch(/REQUEST_NOT_FOUND/);
    });
  });

  // ------------------------------------------------------------------ completion (one time) and everything after it
  describe('execution, single use, and disabled afterwards', () => {
    it('two parallel executions: exactly one elevates; the other reports already bootstrapped; audit trail is immutable', async () => {
      const target = await createUser();
      const targetSession = await createSession(target);
      const a1 = await createUser({role: 'ADMIN'});
      const a2 = await createUser({role: 'ADMIN'});
      const {requestId} = await newRequest(target);
      const r1 = await approve(a1, await createSession(a1), requestId);
      const r2 = await approve(a2, await createSession(a2), requestId);
      expect([r1.status, r2.status]).toEqual([201, 201]);

      const results = await Promise.all([
        lib.executeBootstrap(db, {requestId, dryRun: false, operator: 'op@host'}),
        lib.executeBootstrap(db, {requestId, dryRun: false, operator: 'op@host'}),
        lib.executeBootstrap(db, {requestId, dryRun: false, operator: 'op@host'}),
      ]);
      expect(results.filter(r => r.status === 'executed')).toHaveLength(1);
      expect(results.filter(r => r.status === 'already_bootstrapped')).toHaveLength(2);

      expect(await role(target.id)).toBe('SUPER_ADMIN');
      expect((await db.query('SELECT revoked_at FROM auth_sessions WHERE id=$1', [targetSession])).rows[0].revoked_at).not.toBeNull(); // must sign in again
      expect((await db.query(`SELECT status FROM admin_bootstrap_requests WHERE id=$1`, [requestId])).rows[0].status).toBe('EXECUTED');
      expect(await count(`SELECT count(*)::int c FROM admin_bootstrap_state`)).toBe(1);

      const audit = (await db.query(`SELECT actor_id, detail FROM operations_audit WHERE action='Super Admin bootstrap executed'`)).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0].actor_id).toBe('bootstrap-cli');
      expect(audit[0].detail).toMatchObject({requestId, reason: expect.stringContaining('platform owner')});
      expect(audit[0].detail.approvals).toHaveLength(2);
      await expect(db.query(`UPDATE operations_audit SET action='x' WHERE action='Super Admin bootstrap executed'`)).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM operations_audit WHERE action='Super Admin bootstrap executed'`)).rejects.toThrow(/append-only/);
      await expect(db.query(`UPDATE admin_bootstrap_state SET completed_at = NOW()`)).rejects.toThrow(/append-only/);
      await expect(db.query(`INSERT INTO admin_bootstrap_state (completed_at, request_id, target_user_id) VALUES (NOW(),'x','y')`)).rejects.toThrow(); // singleton
    });

    it('afterwards: re-running is a harmless no-op, and new requests, approvals and elevations are all refused', async () => {
      const superAdmin = (await db.query(`SELECT id FROM users WHERE role='SUPER_ADMIN'`)).rows[0];
      const again = await lib.executeBootstrap(db, {requestId: crypto.randomUUID(), dryRun: false});
      expect(again.status).toBe('already_bootstrapped');
      const other = await createUser();
      await reject(newRequest(other), 'ALREADY_BOOTSTRAPPED');
      const admin = await createUser({role: 'ADMIN'});
      const approval = await approve(admin, await createSession(admin), crypto.randomUUID());
      expect(approval.status).toBeGreaterThanOrEqual(403); // not available once bootstrapped
      expect(await role(other.id)).toBe('USER');
      expect(await count(`SELECT count(*)::int c FROM users WHERE role='SUPER_ADMIN'`)).toBe(1);
      expect(superAdmin.id).toBeTruthy();

      const env = {ADMIN_BOOTSTRAP_ENABLED: 'true', ADMIN_BOOTSTRAP_ENVIRONMENT: 'staging'};
      const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/bootstrap-super-admin.js'), 'status', '--environment', 'staging'], {encoding: 'utf8', env: {...process.env, ...env}});
      expect(result.stdout).toMatch(/completed: true \| super admin exists: true/);
    });
  });
});

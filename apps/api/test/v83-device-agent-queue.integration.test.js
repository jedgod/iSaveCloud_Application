/**
 * v8.3: the device agent command queue (pull pending commands, report scan / Lost Mode progress).
 * Runs against a throwaway scratch database built from the repo's own migrations. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v8.3 device agent command queue (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;

  async function createUser() {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(
      `INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file)
       VALUES ($1,$2,'Test User',TRUE,'USER','pro','pro','active',25,3,TRUE)`,
      [id, email],
    );
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,$3,$4,$5,$6)`,
      [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), new Date()],
    );
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  async function queue(userId, deviceId, command, extra = {}) {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO device_commands (id,"userId","deviceId",command,status,payload,"issuedAt","expiresAt") VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW() - make_interval(secs => $7::int),CASE WHEN $8::int IS NULL THEN NULL ELSE NOW() + make_interval(secs => $8::int) END)`,
      [id, userId, deviceId, command, extra.status || 'QUEUED', JSON.stringify(extra.payload || {}), extra.ageSeconds || 0, extra.expiresInSeconds ?? null],
    );
    return id;
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});
  const pending = (u, deviceId) => as(u, 'get', `/api/v1/device-agent/pending-commands?deviceId=${deviceId}`);
  const scanStatus = (u, commandId, status, extra = {}) => as(u, 'post', '/api/v1/device-agent/security-scan-status').send({commandId, status, ...extra});
  const rowOf = async id => (await db.query(`SELECT * FROM device_commands WHERE id=$1`, [id])).rows[0];

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83_agent_queue_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v83-agent-queue',
      COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket',
      AWS_REGION: 'us-east-1',
      AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
      AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
    });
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

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('pulling pending commands', () => {
    it('returns only the supported queued commands for the caller\'s own device, oldest first, and marks them SENT', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const scan = await queue(u.id, device, 'SECURITY_SCAN', {payload: {scanMode: 'FULL'}, ageSeconds: 60});
      const stop = await queue(u.id, device, 'LOST_MODE_STOP');
      const unsupported = await queue(u.id, device, 'UPDATE_OS');
      const finished = await queue(u.id, device, 'SECURITY_SCAN', {status: 'COMPLETED'});

      const res = await pending(u, device);
      expect(res.status).toBe(200);
      expect(res.body.commands.map(c => c.id)).toEqual([scan, stop]);
      expect(res.body.commands[0]).toMatchObject({command: 'SECURITY_SCAN', status: 'SENT', payload: {scanMode: 'FULL'}});
      expect((await rowOf(scan)).status).toBe('SENT');
      expect((await rowOf(unsupported)).status).toBe('QUEUED');
      expect((await rowOf(finished)).status).toBe('COMPLETED');

      // A second pull still offers SENT commands (the device may have restarted) but never invents new ones.
      expect((await pending(u, device)).body.commands.map(c => c.id)).toEqual([scan, stop]);
    });

    it('another user cannot pull a device\'s commands, and deviceId is required', async () => {
      const owner = await createUser();
      const intruder = await createUser();
      const device = await createDevice(owner.id);
      const id = await queue(owner.id, device, 'LOST_MODE_STOP');
      expect((await pending(intruder, device)).status).toBe(404);
      expect((await as(owner, 'get', '/api/v1/device-agent/pending-commands')).status).toBe(400);
      expect((await rowOf(id)).status).toBe('QUEUED');
    });

    it('commands the device never picked up are expired instead of running late', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const stale = await queue(u.id, device, 'SECURITY_SCAN', {ageSeconds: 3 * 3600});
      const lapsed = await queue(u.id, device, 'LOST_MODE_STOP', {expiresInSeconds: -60});
      const fresh = await queue(u.id, device, 'LOST_MODE_STOP', {expiresInSeconds: 600});
      const res = await pending(u, device);
      expect(res.body.commands.map(c => c.id)).toEqual([fresh]);
      expect((await rowOf(stale)).status).toBe('EXPIRED');
      expect((await rowOf(lapsed)).status).toBe('EXPIRED');
    });
  });

  describe('reporting a security scan', () => {
    it('runs ACKNOWLEDGED -> RUNNING -> COMPLETED and stores a rebuilt, bounded result (threatsFound is derived server-side)', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const id = await queue(u.id, device, 'SECURITY_SCAN', {status: 'SENT'});

      expect((await scanStatus(u, id, 'ACKNOWLEDGED')).body.status).toBe('ACKNOWLEDGED');
      expect((await scanStatus(u, id, 'RUNNING')).body.status).toBe('RUNNING');
      const done = await scanStatus(u, id, 'COMPLETED', {
        result: {
          evidence: {
            scanMode: 'FULL',
            threatsFound: 0, // a lying device: must be ignored
            injected: 'x'.repeat(100000),
            checks: [{id: 'root', title: 'Root access', passed: true}],
            findings: [
              {id: 'adb', severity: 'MEDIUM', title: 'USB debugging is on', detail: 'd'.repeat(5000)},
              {id: 'patch', severity: 'bogus', title: 'Patch level noted'},
            ],
          },
        },
      });
      expect(done.status).toBe(200);
      expect(done.body.status).toBe('COMPLETED');
      const evidence = done.body.result.evidence;
      expect(evidence.threatsFound).toBe(1); // MEDIUM counts; the unknown severity became INFO
      expect(evidence.findings[0].detail.length).toBe(400);
      expect(evidence.findings[1].severity).toBe('INFO');
      expect(evidence.injected).toBeUndefined();
      expect(JSON.stringify(done.body.result).length).toBeLessThan(5000);
      expect((await db.query(`SELECT action FROM device_audit_logs WHERE "commandId"=$1`, [id])).rows.map(r => r.action)).toContain('DEVICE_SECURITY_SCAN_COMPLETED');
    });

    it('records a failure with its reason, and terminal states are immutable', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const id = await queue(u.id, device, 'SECURITY_SCAN', {status: 'SENT'});
      const failed = await scanStatus(u, id, 'FAILED', {failureReason: 'Scan is not supported on this platform.'});
      expect(failed.body).toMatchObject({status: 'FAILED', failureReason: 'Scan is not supported on this platform.'});
      expect((await scanStatus(u, id, 'FAILED')).status).toBe(200); // idempotent replay
      const again = await scanStatus(u, id, 'COMPLETED', {result: {evidence: {}}});
      expect(again.status).toBe(409);
      expect((await rowOf(id)).status).toBe('FAILED');
    });

    it('rejects other users, other command types, and bad input', async () => {
      const owner = await createUser();
      const intruder = await createUser();
      const device = await createDevice(owner.id);
      const scan = await queue(owner.id, device, 'SECURITY_SCAN', {status: 'SENT'});
      const lock = await queue(owner.id, device, 'LOCK_DEVICE', {status: 'SENT'});
      expect((await scanStatus(intruder, scan, 'COMPLETED')).status).toBe(404);
      expect((await scanStatus(owner, lock, 'COMPLETED')).status).toBe(404); // not a scan
      expect((await scanStatus(owner, scan, 'VERIFIED')).status).toBe(400);
      expect((await scanStatus(owner, '', 'COMPLETED')).status).toBe(400);
      expect((await rowOf(scan)).status).toBe('SENT');
      expect((await rowOf(lock)).status).toBe('SENT');
    });
  });

  describe('Mark Recovered end to end', () => {
    it('the queued LOST_MODE_STOP reaches the device, which reports it completed', async () => {
      const u = await createUser();
      const device = await createDevice(u.id);
      const caseId = crypto.randomUUID();
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','LOST_MODE_ACTIVE')`, [caseId, u.id, device]);
      await db.query(`INSERT INTO lost_mode_sessions (id,"recoveryCaseId","deviceId","userId",status) VALUES ($1,$2,$3,$4,'ACTIVE')`, [crypto.randomUUID(), caseId, device, u.id]);

      expect((await as(u, 'patch', `/api/v1/recovery/cases/${caseId}/recovered`)).status).toBe(200);

      const pulled = (await pending(u, device)).body.commands;
      expect(pulled).toHaveLength(1);
      expect(pulled[0]).toMatchObject({command: 'LOST_MODE_STOP', status: 'SENT'});

      const report = await as(u, 'post', '/api/v1/device-agent/lost-mode-status').send({commandId: pulled[0].id, status: 'ACKNOWLEDGED'});
      expect(report.status).toBe(200);
      const done = await as(u, 'post', '/api/v1/device-agent/lost-mode-status').send({commandId: pulled[0].id, status: 'COMPLETED', result: {lostModeDisabled: true}});
      expect(done.body).toMatchObject({status: 'COMPLETED'});
      expect((await pending(u, device)).body.commands).toHaveLength(0);
    });
  });
});

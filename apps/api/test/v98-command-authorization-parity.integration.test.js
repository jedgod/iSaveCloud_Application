/**
 * v9.8: the same remote action gets the same answer from the shared command route (POST /devices/:id/commands, used by the phone and now the desktop) and from the
 * older desktop routes (/locate, /lock, /backup-now, /play-siren). Owner, other account, signed-out, missing two-step, unsupported action, duplicate request, offline
 * device (queued, never "done"), audit records, and an un-enrolled device under the production rule. Needs RUN_DB_TESTS=1; runs on a scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

// action -> how the shared route names it, and which older route does the same job
const ACTIONS = {
  locate: {type: 'LOCATE_DEVICE', legacy: 'locate', sensitive: false},
  lock: {type: 'REMOTE_LOCK', legacy: 'lock', sensitive: true},
  backup: {type: 'BACKUP_DEVICE', legacy: 'backup-now', sensitive: false},
  alarm: {type: 'PLAY_ALARM', legacy: 'play-siren', sensitive: false},
};

describeDb('v9.8 one authorization for the shared and the older command routes (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const key = () => `k-${crypto.randomUUID()}`;

  async function createUser({mfa = true} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Cmd User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {enrolled = true} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    if (enrolled) await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, crypto.randomUUID()]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const shared = (u, deviceId, name, k = key()) => as(u, 'post', `/devices/${deviceId}/commands`).set('Idempotency-Key', k).send({commandType: ACTIONS[name].type, reason: 'test'});
  const older = (u, deviceId, name) => as(u, 'post', `/devices/${deviceId}/${ACTIONS[name].legacy}`).send({reason: 'test'});
  const issued = async (deviceId) => ({
    r7: (await db.query('SELECT count(*)::int n FROM r7.commands WHERE device_id=$1', [deviceId])).rows[0].n,
    legacy: (await db.query(`SELECT count(*)::int n FROM device_commands WHERE "deviceId"=$1`, [deviceId])).rows[0].n,
  });
  const total = async (deviceId) => { const c = await issued(deviceId); return c.r7 + c.legacy; };
  const ok = (status) => status >= 200 && status < 300;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v98_command_parity_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v98-command-parity', COMMAND_SIGNING_SECRET: 'c'.repeat(40)});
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
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    app = require('../src/index').buildApp();
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe.each(Object.keys(ACTIONS))('%s', (name) => {
    const alarm = name === 'alarm';

    it('an enrolled device of the signed-in owner gets the same answer from both routes', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const a = await shared(u, d, name); const b = await older(u, d, name);
      if (alarm) { expect([a.status, b.status]).toEqual([501, 501]); expect(await total(d)).toBe(0); return; } // delivery is not certified: nothing is queued by either route
      expect([ok(a.status), ok(b.status)]).toEqual([true, true]);
    });

    it("another account's device is refused by both routes and nothing is queued", async () => {
      const owner = await createUser(); const intruder = await createUser(); const d = await createDevice(owner.id);
      const a = await shared(intruder, d, name); const b = await older(intruder, d, name);
      expect([ok(a.status), ok(b.status)]).toEqual([false, false]);
      expect([403, 404, 501]).toContain(a.status); expect([403, 404, 501]).toContain(b.status);
      expect(await total(d)).toBe(0);
    });

    it('a request without a sign-in is refused (401) by both routes', async () => {
      const owner = await createUser(); const d = await createDevice(owner.id);
      const a = await request(app).post(`/api/v1/devices/${d}/commands`).set('Idempotency-Key', key()).send({commandType: ACTIONS[name].type});
      const b = await request(app).post(`/api/v1/devices/${d}/${ACTIONS[name].legacy}`).send({});
      expect([a.status, b.status]).toEqual([401, 401]);
    });

    it('an enrolled-device rule applies to both: a device that never proved its key is refused when attestation is required', async () => {
      const prior = process.env.COMMAND_POLICY_REQUIRE_ATTESTATION; process.env.COMMAND_POLICY_REQUIRE_ATTESTATION = 'true';
      try {
        const u = await createUser(); const d = await createDevice(u.id, {enrolled: false});
        const a = await shared(u, d, name); const b = await older(u, d, name);
        expect([ok(a.status), ok(b.status)]).toEqual([false, false]);
        expect(await total(d)).toBe(0);
      } finally { if (prior === undefined) delete process.env.COMMAND_POLICY_REQUIRE_ATTESTATION; else process.env.COMMAND_POLICY_REQUIRE_ATTESTATION = prior; }
    });
  });

  it('missing two-step: Lock is refused by both routes where it is required, and nothing is queued', async () => {
    const u = await createUser({mfa: false}); const d = await createDevice(u.id);
    const a = await shared(u, d, 'lock'); const b = await older(u, d, 'lock');
    expect([ok(a.status), ok(b.status)]).toEqual([false, false]);
    expect([a.status, b.status]).toEqual([403, 403]);
    expect(await total(d)).toBe(0);
    // locate and backup do not need it
    expect(ok((await shared(u, d, 'locate')).status)).toBe(true);
    expect(ok((await shared(u, d, 'backup')).status)).toBe(true);
  });

  it('an unsupported action is refused', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const res = await as(u, 'post', `/devices/${d}/commands`).set('Idempotency-Key', key()).send({commandType: 'FORMAT_EVERYTHING'});
    expect(ok(res.status)).toBe(false);
    expect(await total(d)).toBe(0);
  });

  it('the shared route needs an Idempotency-Key, and a repeat of the same key is one command', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const none = await as(u, 'post', `/devices/${d}/commands`).send({commandType: 'LOCATE_DEVICE'});
    expect(ok(none.status)).toBe(false);
    const k = key();
    const first = await shared(u, d, 'locate', k); const again = await shared(u, d, 'locate', k);
    expect([ok(first.status), ok(again.status)]).toEqual([true, true]);
    expect(first.body.id).toBe(again.body.id);
    expect((await issued(d)).r7).toBe(1);
  });

  it('a repeat Backup, by either route, is one queued request', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const a = await shared(u, d, 'backup'); const b = await shared(u, d, 'backup'); const c = await older(u, d, 'backup');
    expect([a.status, b.status, c.status]).toEqual([201, 200, 200]);
    expect(b.body.duplicate).toBe(true);
    expect((await issued(d)).legacy).toBe(1);
  });

  it('an offline device: the request is queued and is not reported as done', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const locate = await shared(u, d, 'locate');
    expect(locate.body.status).toBe('QUEUED');
    expect(locate.body.osEnforcementVerified).toBe(false);
    const row = (await db.query('SELECT state, acknowledged_at FROM r7.commands WHERE id=$1', [locate.body.id])).rows[0];
    expect([row.state, row.acknowledged_at]).toEqual(['pending', null]);
    const backup = await shared(u, d, 'backup');
    expect(backup.body.command.status).toBe('QUEUED');
    expect(backup.body.command.completedAt).toBeUndefined();
    const lock = await older(u, d, 'lock');
    expect(lock.body.command.status).toBe('QUEUED');
    expect((await db.query(`SELECT status FROM devices WHERE id=$1`, [d])).rows[0].status).not.toBe('LOCKED'); // dispatch does not change the device's state
  });

  it('audit records: accepted requests and refusals are both written', async () => {
    const u = await createUser(); const intruder = await createUser(); const noMfa = await createUser({mfa: false});
    const d = await createDevice(u.id); const d2 = await createDevice(noMfa.id);
    const locate = await shared(u, d, 'locate');
    const chain = await db.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1`, [locate.body.id]);
    expect(chain.rows.map((r) => r.event_type)).toContain('COMMAND_QUEUED');
    await older(u, d, 'backup');
    expect((await db.query(`SELECT 1 FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_BACKUP_NOW_QUEUED'`, [d])).rowCount).toBe(1);
    await older(noMfa, d2, 'lock'); await shared(noMfa, d2, 'lock');
    const denied = await db.query(`SELECT 1 FROM device_audit_logs WHERE "deviceId"=$1 AND action LIKE 'DEVICE_COMMAND_DENIED%'`, [d2]);
    expect(denied.rowCount).toBeGreaterThanOrEqual(1);
    await shared(intruder, d, 'lock');
    expect(await total(d)).toBe(2); // the locate and the backup; the intruder added nothing
  });
});

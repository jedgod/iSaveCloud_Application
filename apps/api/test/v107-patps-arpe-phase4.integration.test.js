/**
 * v10.7: ARPE phase 4. Durable owner notifications (IN_APP and EMAIL jobs with retries and honest delivery status), and the backup hold: a quarantined device's backups are held
 * through the backups' own delete guard, a completed encrypted backup is verified by a worker, and release needs recovery + a new key + a verified backup + fresh step-up.
 * Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const {execSync} = require('child_process');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {canonical} = require('../src/r6/crypto.cjs');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const SIGNALS = '/api/v1/r7/agent/arpe/signals';

describeDb('v10.7 ARPE phase 4: notifications and backup hold (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
  const n = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int c FROM ${table} WHERE ${where}`, params)).rows[0].c;

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Phase4 User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, email, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = uuid(); const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,"serialNumber",trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','Android','Galaxy A03s','RF8M0123ABCD','verified',NOW())`, [id, userId, `Phone ${id.slice(0, 5)}`]);
    const key = (await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5) RETURNING id`, [userId, id, kp.publicKey.export({type: 'spki', format: 'pem'}), uuid(), 'a'.repeat(64)])).rows[0];
    await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, key.id]);
    return {id, userId, keyId: key.id, kp};
  }
  const sign = (kp, text) => crypto.sign('sha256', Buffer.from(text), {key: kp.privateKey, dsaEncoding: 'der'}).toString('base64url');
  function build(u, d, target, inner) {
    const rawInner = JSON.stringify(inner); const body = JSON.stringify({rawBody: rawInner});
    const nonce = crypto.randomBytes(12).toString('hex'); const timestamp = Date.now();
    const message = canonical({method: 'POST', target, deviceId: d.id, nonce, timestamp, body: Buffer.from(body)});
    const headers = {'x-r6-key-id': d.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': d.id, 'x-r6-signature': sign(d.kp, message), 'x-event-signature': sign(d.kp, rawInner)};
    return {send: () => request(app).post(target).set('Authorization', `Bearer ${u.token}`).set(headers).set('Content-Type', 'application/json').send(body)};
  }
  const signal = (over = {}) => ({signalId: `sig-${uuid()}`, signal: 'HEARTBEAT', confidence: 'LOW', evidenceDigest: sha('e'), ...over});

  const phase4 = () => require('../src/patps-engines/arpe-phase4');
  const {NOT_ON_HOLD_SQL} = require('../src/lib/legal-hold');
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const addBackup = async (u, d, {status = 'COMPLETED', encrypted = true, checksum = 'abc', size = 1024, meta = {}} = {}) => {
    const id = uuid();
    await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType",status,encrypted,checksum,"sizeBytes",metadata,"completedAt","createdAt","updatedAt") VALUES ($1,$2,$3,'FULL',$4::"BackupStatus",$5,$6,$7,$8::jsonb,now(),now(),now())`, [id, u.id, d.id, status, encrypted, checksum, size, JSON.stringify(meta)]);
    return id;
  };
  const quarantine = (u, d) => build(u, d, SIGNALS, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'})).send();
  const jobs = async (d) => (await db.query('SELECT channel, status, attempts, last_error, delivery_ref FROM arpe_notification_jobs WHERE device_id=$1 ORDER BY channel', [d.id])).rows;
  const due = (d) => db.query(`UPDATE arpe_notification_jobs SET next_attempt_at = now() - interval '1 second' WHERE device_id=$1`, [d.id]);
  const noEmail = () => null;

  beforeAll(async () => {
    execSync('npx tsc -p engines', {cwd: path.resolve(__dirname, '..'), stdio: 'ignore'});
    scratch = await createScratchDatabase('isavecloud_v107_phase4_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v107-phase4'});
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
    await as(await createUser(), 'get', '/mobile/activity'); // creates the Activity Log table the IN_APP notice is written to
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('notifications', () => {
    it('quarantine writes one IN_APP and one EMAIL job in the same transaction', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await quarantine(u, d)).status).toBe(202);
      expect((await jobs(d)).map((j) => [j.channel, j.status])).toEqual([['EMAIL', 'PENDING'], ['IN_APP', 'PENDING']]);
    });

    it('the worker delivers IN_APP; with no e-mail provider the EMAIL job FAILS honestly (never SENT) and is retried later', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await quarantine(u, d);
      await phase4().processNotificationJobs(db, {config: noEmail});
      const rows = await jobs(d);
      expect(rows.find((j) => j.channel === 'IN_APP')).toMatchObject({status: 'SENT', attempts: 1});
      expect(rows.find((j) => j.channel === 'EMAIL')).toMatchObject({status: 'FAILED', attempts: 1, last_error: 'EMAIL_PROVIDER_NOT_CONFIGURED', delivery_ref: null});
      expect(await n('mobile_activity_logs', `user_id=$1 AND title='iSaveCloud device security alert'`, [u.id])).toBe(1);
      await due(d); // only the failed e-mail is attempted again; the sent in-app job is not
      expect(await phase4().processNotificationJobs(db, {config: noEmail})).toBe(1);
    });

    it('the EMAIL job is SENT only when the provider returns an id; a rejected or id-less response is a failure with a backoff', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await quarantine(u, d);
      await db.query(`UPDATE arpe_notification_jobs SET status='SENT' WHERE device_id=$1 AND channel='IN_APP'`, [d.id]);
      const settings = () => ({apiKey: 'k', from: 'a@b.c'}); const calls = [];
      await phase4().processNotificationJobs(db, {config: settings, send: async () => ({ok: false, status: 500, json: async () => ({})})});
      expect((await jobs(d)).find((j) => j.channel === 'EMAIL')).toMatchObject({status: 'FAILED', last_error: 'EMAIL_PROVIDER_REJECTED_500'});
      await due(d);
      await phase4().processNotificationJobs(db, {config: settings, send: async () => ({ok: true, status: 200, json: async () => ({})})});
      expect((await jobs(d)).find((j) => j.channel === 'EMAIL')).toMatchObject({status: 'FAILED', last_error: 'EMAIL_PROVIDER_NO_ID'});
      await due(d);
      await phase4().processNotificationJobs(db, {config: settings, send: async (url, init) => { calls.push([url, JSON.parse(init.body)]); return {ok: true, status: 200, json: async () => ({id: 'msg_123'})}; }});
      expect((await jobs(d)).find((j) => j.channel === 'EMAIL')).toMatchObject({status: 'SENT', attempts: 3, delivery_ref: 'msg_123', last_error: null});
      expect(calls[0][1].to).toEqual([u.email]);
    });

    it('after max_attempts a job stays FAILED and is no longer retried; the owner sees it in the device status', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await quarantine(u, d);
      await db.query(`UPDATE arpe_notification_jobs SET max_attempts = 2 WHERE device_id=$1 AND channel='EMAIL'`, [d.id]);
      for (let i = 0; i < 4; i += 1) { await due(d); await phase4().processNotificationJobs(db, {config: noEmail}); }
      expect((await jobs(d)).find((j) => j.channel === 'EMAIL')).toMatchObject({status: 'FAILED', attempts: 2});
      const status = await as(u, 'get', `/arpe/devices/${d.id}`);
      expect(status.body.notices.find((x) => x.channel === 'EMAIL')).toMatchObject({status: 'FAILED', attempts: 2, last_error: 'EMAIL_PROVIDER_NOT_CONFIGURED'});
      expect(status.body.antiReset.status).toBe('enrollment_required');
    });
  });

  describe('backup hold', () => {
    it('quarantine sets the security hold on existing backups; the delete guard refuses them and the staff legal hold is a separate flag', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const plain = await addBackup(u, d); const staff = await addBackup(u, d, {meta: {legalHold: true}});
      await quarantine(u, d);
      const flags = (await db.query(`SELECT id, metadata->>'securityHold' sh, metadata->>'legalHold' lh FROM device_backups WHERE "deviceId"=$1`, [d.id])).rows;
      expect(flags.find((r) => r.id === plain)).toMatchObject({sh: 'true', lh: null});
      expect(flags.find((r) => r.id === staff)).toMatchObject({sh: 'true', lh: 'true'});
      expect((await db.query(`DELETE FROM device_backups WHERE "deviceId"=$1 AND ${NOT_ON_HOLD_SQL}`, [d.id])).rowCount).toBe(0);
    });

    it('the worker verifies a completed, encrypted backup with a checksum; incomplete, unencrypted or checksum-less ones do not count; later backups are held too', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await addBackup(u, d, {status: 'RUNNING'}); await addBackup(u, d, {encrypted: false}); await addBackup(u, d, {checksum: null});
      await quarantine(u, d);
      await phase4().verifyHolds(db);
      expect((await db.query('SELECT verified_backup_id, last_checked_at FROM arpe_backup_holds WHERE device_id=$1', [d.id])).rows[0]).toMatchObject({verified_backup_id: null});
      const good = await addBackup(u, d); // created after the quarantine: not flagged until the worker runs
      await phase4().verifyHolds(db);
      expect((await db.query('SELECT verified_backup_id FROM arpe_backup_holds WHERE device_id=$1', [d.id])).rows[0].verified_backup_id).toBe(good);
      expect((await db.query(`SELECT metadata->>'securityHold' sh FROM device_backups WHERE id=$1`, [good])).rows[0].sh).toBe('true');
      expect((await as(u, 'get', `/arpe/devices/${d.id}`)).body.backupHold).toMatchObject({backup_verified: true});
    });

    describe('release', () => {
      const release = (u, d) => as(u, 'post', `/arpe/devices/${d.id}/backup-hold/release`).send({note: 'recovered'});
      const trust = (u, d) => db.query(`INSERT INTO arpe_trust_history (tenant_id, device_id, previous_state, new_state, trust_generation, reason, created_at) VALUES ($1,$2,'QUARANTINED','OWNER_VERIFIED',1,'test', clock_timestamp())`, [u.id, d.id]);
      const newKey = (u, d) => {
        const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
        return db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5)`, [u.id, d.id, kp.publicKey.export({type: 'spki', format: 'pem'}), uuid(), 'b'.repeat(64)]);
      };

      it('is refused until every condition is true, in order: recovery, new key, verified backup, fresh step-up, and only the owner may ask', async () => {
        const u = await createUser(); const d = await createDevice(u.id); const other = await createUser();
        await addBackup(u, d); await quarantine(u, d);
        expect((await release(u, d)).body.code).toBe('RECOVERY_NOT_COMPLETE');
        await trust(u, d);
        expect((await release(u, d)).body.code).toBe('NEW_DEVICE_KEY_REQUIRED');
        await newKey(u, d);
        expect((await release(u, d)).body.code).toBe('BACKUP_NOT_VERIFIED');
        await phase4().verifyHolds(db);
        await db.query(`UPDATE auth_sessions SET last_step_up_at = NOW() - interval '2 hours', mfa_verified_at = NOW() - interval '2 hours' WHERE id=$1`, [u.sid]);
        expect((await release(u, d)).body.code).toBe('FRESH_STEP_UP_REQUIRED');
        expect((await release(other, d)).status).toBe(404);
        expect(await n('arpe_backup_holds', 'device_id=$1 AND released_at IS NULL', [d.id])).toBe(1);
      });

      it('releases only the security hold: backups become deletable again, a staff legal hold stays, and it is audited', async () => {
        const u = await createUser(); const d = await createDevice(u.id);
        const plain = await addBackup(u, d); const staff = await addBackup(u, d, {meta: {legalHold: true}});
        await quarantine(u, d); await phase4().verifyHolds(db); await trust(u, d); await newKey(u, d);
        const res = await release(u, d);
        expect([res.status, res.body.released]).toEqual([200, true]);
        const flags = (await db.query(`SELECT id, metadata->>'securityHold' sh, metadata->>'legalHold' lh FROM device_backups WHERE "deviceId"=$1`, [d.id])).rows;
        expect(flags.find((r) => r.id === plain)).toMatchObject({sh: null});
        expect(flags.find((r) => r.id === staff)).toMatchObject({sh: null, lh: 'true'});
        expect((await db.query(`DELETE FROM device_backups WHERE "deviceId"=$1 AND ${NOT_ON_HOLD_SQL}`, [d.id])).rowCount).toBe(1);
        expect(await n('sil_audit_events', `device_id=$1 AND action='ARPE_BACKUP_HOLD_RELEASED'`, [d.id])).toBe(1);
        expect((await release(u, d)).body.code).toBe('NO_ACTIVE_HOLD');
      });
    });
  });
});

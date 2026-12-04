/**
 * v10.2: PATPS managed theft protection (Prevent Wipe / Remote Wipe). Remote Wipe is OFF by default and cannot be queued without a server-verified managed
 * enrollment, a fresh MFA step-up away from the target device, the exact typed confirmation, an open recovery case with preserved evidence and a fresh encrypted
 * backup. A wipe is only COMPLETED by a receipt signed with the device's hardware key that matches the command's nonce and payload digest. Needs RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v10.2 PATPS managed wipe (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let svc; let adapters; let canonical; let sha256;
  const KEY = () => `idem-${crypto.randomUUID()}`;

  async function createUser({mfa = true} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Wipe User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, token: signAccessToken({sub: id, email, sid}), req: {auth: {userId: id, sessionId: sid}, header: () => undefined}};
  }
  async function createDevice(userId, {managed = false} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','Android','Galaxy A03s','verified',NOW())`, [id, userId, `Phone ${id.slice(0, 6)}`]);
    let enrollment = null;
    if (managed) {
      enrollment = crypto.randomUUID();
      await db.query(`INSERT INTO patps_management_enrollments (enrollment_id,user_id,device_id,management_mode,status,verified_at) VALUES ($1,$2,$3,'ANDROID_DEVICE_OWNER','VERIFIED',now())`, [enrollment, userId, id]);
    }
    return {id, enrollment, name: (await db.query('SELECT name FROM devices WHERE id=$1', [id])).rows[0].name};
  }
  const addCase = async (userId, deviceId, status = 'LOST_MODE_ACTIVE') => { const id = crypto.randomUUID(); await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN',$4)`, [id, userId, deviceId, status]); return id; };
  const addBackup = (userId, deviceId, {status = 'COMPLETED', encrypted = true, ageHours = 1} = {}) => db.query(
    `INSERT INTO device_backups (id,"userId","deviceId","backupType",status,encrypted,checksum,"sizeBytes","createdAt","updatedAt") VALUES ($1,$2,$3,'FULL',$4,$5,'abc123',2048,now() - ($6 || ' hours')::interval, now())`, [crypto.randomUUID(), userId, deviceId, status, encrypted, String(ageHours)]);
  const addSnapshot = (userId, deviceId, caseId) => db.query(`INSERT INTO patps_evidence_snapshots (device_id,user_id,recovery_case_id,manifest,manifest_sha256) VALUES ($1,$2,$3,'{}'::jsonb,$4)`, [deviceId, userId, caseId, 'a'.repeat(64)]);
  const count = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int n FROM ${table} WHERE ${where}`, params)).rows[0].n;

  // stand-in adapters that say "yes" except where a test turns one off
  const okAdapters = (over = {}) => ({
    verifyRecentStepUp: async () => {}, verifyR7AuditAppend: async () => {}, verifyRecoveryReview: async () => ({reviewed: true}), verifyManagementAttestation: async () => {},
    verifyBackupReadiness: async () => ({ready: true, backupId: 'backup-1'}), verifyDeviceReceipt: async () => {}, ...over,
  });
  const service = (over = {}, env = {PATPS_REMOTE_WIPE_ENABLED: 'true'}) => require('../src/patps/service').createPatpsService({pool: db, adapters: okAdapters(over), env});

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v102_patps_wipe_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v102-patps-wipe'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    ({canonical, sha256} = require('../src/patps/crypto'));
    adapters = require('../src/patps/real-adapters').createRealAdapters({pool: db});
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
    svc = service();
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('over HTTP with the real adapters', () => {
    const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);

    it('Remote Wipe is disabled by default, and a signed-out caller gets 401', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      delete process.env.PATPS_REMOTE_WIPE_ENABLED;
      const res = await as(u, 'post', `/devices/${d.id}/patps/remote-wipe`).set('Idempotency-Key', KEY()).send({typedConfirmation: `WIPE ${d.name}`, recoveryCaseId: 'x'});
      expect([res.status, res.body.code]).toEqual([503, 'WIPE_DISABLED']);
      expect((await request(app).post(`/api/v1/devices/${d.id}/patps/remote-wipe`).send({})).status).toBe(401);
      expect(await count('patps_commands', 'device_id=$1', [d.id])).toBe(0);
    });

    it('Prevent Wipe needs a fresh MFA step-up, then a managed enrollment, and never queues without both', async () => {
      const weak = await createUser({mfa: false}); const dw = await createDevice(weak.id, {managed: true});
      const noMfa = await as(weak, 'post', `/devices/${dw.id}/patps/prevent-wipe`).set('Idempotency-Key', KEY()).send({});
      expect([noMfa.status, noMfa.body.code]).toEqual([403, 'MFA_STEP_UP_REQUIRED']);
      const u = await createUser(); const plain = await createDevice(u.id);
      const unmanaged = await as(u, 'post', `/devices/${plain.id}/patps/prevent-wipe`).set('Idempotency-Key', KEY()).send({});
      expect([unmanaged.status, unmanaged.body.code]).toEqual([409, 'MANAGEMENT_REQUIRED']);
      expect(await count('patps_commands', 'device_id = ANY($1)', [[dw.id, plain.id]])).toBe(0);
    });

    it('with the flag on and every other check met, the real attestation adapter still refuses: nothing here can verify managed enrollment', async () => {
      process.env.PATPS_REMOTE_WIPE_ENABLED = 'true';
      try {
        const u = await createUser(); const d = await createDevice(u.id, {managed: true});
        const caseId = await addCase(u.id, d.id); await addSnapshot(u.id, d.id, caseId); await addBackup(u.id, d.id);
        const res = await as(u, 'post', `/devices/${d.id}/patps/remote-wipe`).set('Idempotency-Key', KEY()).send({typedConfirmation: `WIPE ${d.name}`, recoveryCaseId: caseId});
        expect([res.status, res.body.code]).toEqual([503, 'MANAGEMENT_ATTESTATION_UNAVAILABLE']);
        expect(await count('patps_commands', 'device_id=$1', [d.id])).toBe(0);
      } finally { delete process.env.PATPS_REMOTE_WIPE_ENABLED; }
    });

    it('capabilities: wipe is unsupported unless managed AND enabled; Prevent Wipe needs managed', async () => {
      const u = await createUser(); const plain = await createDevice(u.id); const managed = await createDevice(u.id, {managed: true});
      const caps = async (id) => (await as(u, 'get', `/devices/${id}/security/capabilities`)).body.actions;
      expect([(await caps(plain.id)).remoteWipe.supported, (await caps(plain.id)).preventWipe.supported]).toEqual([false, false]);
      expect([(await caps(managed.id)).remoteWipe.supported, (await caps(managed.id)).preventWipe.supported]).toEqual([false, true]); // flag still off
      process.env.PATPS_REMOTE_WIPE_ENABLED = 'true';
      try { expect((await caps(managed.id)).remoteWipe.supported).toBe(true); } finally { delete process.env.PATPS_REMOTE_WIPE_ENABLED; }
    });

    it('status shows the enrollment and whether wipe is enabled, and is scoped to the owner', async () => {
      const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id, {managed: true});
      const mine = await as(u, 'get', `/devices/${d.id}/patps/status`);
      expect([mine.body.enrollment_status, mine.body.remoteWipeEnabled]).toEqual(['VERIFIED', false]);
      expect((await as(other, 'get', `/devices/${d.id}/patps/status`)).body.enrollment_status).toBe('ENROLLMENT_REQUIRED');
    });
  });

  describe('the wipe workflow (stand-in adapters)', () => {
    it('queues a wipe, answers "waiting for a signed receipt", and a repeat of the same key is the same command', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true}); const key = KEY();
      const args = {userId: u.id, deviceId: d.id, key, typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'case-1'};
      const first = await svc.remoteWipe(args); const again = await svc.remoteWipe(args);
      expect([first.state, first.completion, again.commandId]).toEqual(['QUEUED', 'WAITING_FOR_SIGNED_DEVICE_RECEIPT', first.commandId]);
      expect(await count('patps_commands', "device_id=$1 AND command='REMOTE_WIPE'", [d.id])).toBe(1);
    });

    it('refuses a wrong typed confirmation, a missing case, a missing key, and queues nothing', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      const base = {userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'};
      await expect(svc.remoteWipe({...base, typedConfirmation: 'WIPE Something Else'})).rejects.toMatchObject({code: 'CONFIRMATION_MISMATCH'});
      await expect(svc.remoteWipe({...base, recoveryCaseId: ''})).rejects.toMatchObject({code: 'RECOVERY_CASE_REQUIRED'});
      await expect(svc.remoteWipe({...base, key: 'short'})).rejects.toMatchObject({code: 'IDEMPOTENCY_REQUIRED'});
      expect(await count('patps_commands', 'device_id=$1', [d.id])).toBe(0);
    });

    it("another account's device is 404, and an unmanaged device is refused", async () => {
      const owner = await createUser(); const other = await createUser(); const d = await createDevice(owner.id, {managed: true}); const plain = await createDevice(owner.id);
      await expect(svc.remoteWipe({userId: other.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: other.req, recoveryCaseId: 'c'})).rejects.toMatchObject({status: 404});
      await expect(svc.remoteWipe({userId: owner.id, deviceId: plain.id, key: KEY(), typedConfirmation: `WIPE ${plain.name}`, session: owner.req, recoveryCaseId: 'c'})).rejects.toMatchObject({code: 'MANAGEMENT_REQUIRED'});
    });

    it.each([
      ['management attestation', {verifyManagementAttestation: async () => { throw Object.assign(new Error('x'), {status: 503, code: 'MANAGEMENT_ATTESTATION_UNAVAILABLE'}); }}, 'MANAGEMENT_ATTESTATION_UNAVAILABLE'],
      ['recovery review', {verifyRecoveryReview: async () => { throw Object.assign(new Error('x'), {status: 409, code: 'RECOVERY_REVIEW_REQUIRED'}); }}, 'RECOVERY_REVIEW_REQUIRED'],
      ['backup readiness', {verifyBackupReadiness: async () => ({ready: false})}, 'BACKUP_NOT_READY'],
      ['step-up', {verifyRecentStepUp: async () => { throw Object.assign(new Error('x'), {status: 403, code: 'MFA_STEP_UP_REQUIRED'}); }}, 'MFA_STEP_UP_REQUIRED'],
    ])('a failed %s check queues nothing', async (_name, over, code) => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      await expect(service(over).remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'})).rejects.toMatchObject({code});
      expect(await count('patps_commands', 'device_id=$1', [d.id])).toBe(0);
    });

    it('only one active wipe per device', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      const args = (key) => ({userId: u.id, deviceId: d.id, key, typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
      await svc.remoteWipe(args(KEY()));
      await expect(svc.remoteWipe(args(KEY()))).rejects.toMatchObject({code: 'WIPE_PENDING'});
    });

    it('an audit failure undoes the whole action (no command, no idempotency record)', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true}); const key = KEY();
      const broken = service({verifyR7AuditAppend: async () => { throw new Error('audit unavailable'); }});
      await expect(broken.remoteWipe({userId: u.id, deviceId: d.id, key, typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'})).rejects.toThrow('audit unavailable');
      expect(await count('patps_commands', 'device_id=$1', [d.id])).toBe(0);
      expect(await count('patps_idempotency', 'key=$1', [key])).toBe(0);
    });

    it('delivery is not completion: pull marks it delivered, an offline device leaves it pending, and stale commands expire instead of being delivered', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      const queued = await svc.remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
      expect((await db.query('SELECT state FROM patps_commands WHERE id=$1', [queued.commandId])).rows[0].state).toBe('QUEUED'); // device offline: still waiting
      const pulled = await svc.pull({deviceId: d.id});
      expect(pulled.map((c) => c.commandId)).toEqual([queued.commandId]);
      expect((await db.query('SELECT state, completed_at FROM patps_commands WHERE id=$1', [queued.commandId])).rows[0]).toMatchObject({state: 'DELIVERED', completed_at: null});
      expect(await svc.pull({deviceId: d.id})).toEqual([]); // not handed over twice
      const d2 = await createDevice(u.id, {managed: true});
      const stale = await svc.preventWipe({userId: u.id, deviceId: d2.id, key: KEY(), session: u.req});
      await db.query(`UPDATE patps_commands SET expires_at = now() - interval '1 minute' WHERE id=$1`, [stale.commandId]);
      expect(await svc.pull({deviceId: d2.id})).toEqual([]);
      expect((await db.query('SELECT state FROM patps_commands WHERE id=$1', [stale.commandId])).rows[0].state).toBe('EXPIRED');
    });

    describe('receipts', () => {
      async function delivered() {
        const u = await createUser(); const d = await createDevice(u.id, {managed: true});
        const q = await svc.remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
        const [cmd] = await svc.pull({deviceId: d.id});
        return {u, d, q, cmd, body: {nonce: cmd.nonce, payloadDigest: cmd.payloadDigest, success: true, osResult: 'ERASE_COMPLETED', executedAt: new Date().toISOString(), signature: 'sig'}};
      }
      it('only a matching, signed, OS-confirmed receipt completes a wipe, and only once', async () => {
        const {d, q, body} = await delivered();
        expect(await svc.receipt({deviceId: d.id, commandId: q.commandId, body})).toEqual({commandId: q.commandId, state: 'COMPLETED'});
        await expect(svc.receipt({deviceId: d.id, commandId: q.commandId, body})).rejects.toMatchObject({code: 'COMMAND_STATE'}); // replay
      });
      it('a wrong nonce or payload digest is rejected and the command stays open', async () => {
        const {d, q, body} = await delivered();
        await expect(svc.receipt({deviceId: d.id, commandId: q.commandId, body: {...body, nonce: 'wrong'}})).rejects.toMatchObject({code: 'RECEIPT_BINDING'});
        await expect(svc.receipt({deviceId: d.id, commandId: q.commandId, body: {...body, payloadDigest: 'f'.repeat(64)}})).rejects.toMatchObject({code: 'RECEIPT_BINDING'});
        expect((await db.query('SELECT state FROM patps_commands WHERE id=$1', [q.commandId])).rows[0].state).toBe('DELIVERED');
      });
      it('a receipt that says the erase did not happen is FAILED, never COMPLETED', async () => {
        const {d, q, body} = await delivered();
        expect((await svc.receipt({deviceId: d.id, commandId: q.commandId, body: {...body, success: false, osResult: 'ERASE_REFUSED'}})).state).toBe('FAILED');
      });
      it('a command that was never delivered cannot be completed', async () => {
        const u = await createUser(); const d = await createDevice(u.id, {managed: true});
        const q = await svc.remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
        await expect(svc.receipt({deviceId: d.id, commandId: q.commandId, body: {nonce: 'n', payloadDigest: 'd', success: true, osResult: 'ERASE_COMPLETED'}})).rejects.toMatchObject({code: 'COMMAND_STATE'});
      });
      it('a rejected signature leaves the command open', async () => {
        const u = await createUser(); const d = await createDevice(u.id, {managed: true});
        const q = await service({verifyDeviceReceipt: async () => { throw Object.assign(new Error('bad'), {status: 401, code: 'RECEIPT_SIGNATURE'}); }}).remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
        const [cmd] = await svc.pull({deviceId: d.id});
        await expect(service({verifyDeviceReceipt: async () => { throw Object.assign(new Error('bad'), {status: 401, code: 'RECEIPT_SIGNATURE'}); }}).receipt({deviceId: d.id, commandId: q.commandId, body: {nonce: cmd.nonce, payloadDigest: cmd.payloadDigest, success: true, osResult: 'ERASE_COMPLETED'}})).rejects.toMatchObject({code: 'RECEIPT_SIGNATURE'});
        expect((await db.query('SELECT state FROM patps_commands WHERE id=$1', [q.commandId])).rows[0].state).toBe('DELIVERED');
      });
      it('Prevent Wipe is completed by a POLICY_APPLIED receipt and recorded as a verified policy', async () => {
        const u = await createUser(); const d = await createDevice(u.id, {managed: true});
        const q = await svc.preventWipe({userId: u.id, deviceId: d.id, key: KEY(), session: u.req});
        const [cmd] = await svc.pull({deviceId: d.id});
        expect((await svc.receipt({deviceId: d.id, commandId: q.commandId, body: {nonce: cmd.nonce, payloadDigest: cmd.payloadDigest, success: true, osResult: 'POLICY_APPLIED', executedAt: new Date().toISOString(), signature: 's'}})).state).toBe('COMPLETED');
        expect(await count('patps_prevent_wipe_policies', 'enrollment_id=$1', [d.enrollment])).toBe(1);
      });
    });
  });

  describe('the real adapters', () => {
    it('step-up: fresh MFA passes; stale or missing MFA, a signed-out session, and the target device itself are refused', async () => {
      const u = await createUser(); const weak = await createUser({mfa: false}); const d = await createDevice(u.id);
      await expect(adapters.verifyRecentStepUp(u.req, u.id, d.id)).resolves.toBeUndefined();
      await expect(adapters.verifyRecentStepUp(weak.req, weak.id, d.id)).rejects.toMatchObject({code: 'MFA_STEP_UP_REQUIRED'});
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = now() - interval '10 minutes' WHERE id=$1`, [u.sid]);
      await expect(adapters.verifyRecentStepUp(u.req, u.id, d.id)).rejects.toMatchObject({code: 'MFA_STEP_UP_REQUIRED'});
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = now() WHERE id=$1`, [u.sid]);
      await expect(adapters.verifyRecentStepUp({auth: {}, header: () => undefined}, u.id, d.id)).rejects.toMatchObject({status: 401});
      await expect(adapters.verifyRecentStepUp({...u.req, header: (n) => (n === 'x-current-device-id' ? d.id : undefined)}, u.id, d.id)).rejects.toMatchObject({code: 'SAME_DEVICE_RESTRICTED'});
    });

    it('recovery review: an open case with preserved evidence passes; no snapshot, a closed case, or another device refuses', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const other = await createDevice(u.id);
      const caseId = await addCase(u.id, d.id);
      await expect(adapters.verifyRecoveryReview(db, u.id, d.id, caseId)).rejects.toMatchObject({code: 'EVIDENCE_NOT_PRESERVED'});
      await addSnapshot(u.id, d.id, caseId);
      await expect(adapters.verifyRecoveryReview(db, u.id, d.id, caseId)).resolves.toMatchObject({reviewed: true});
      await expect(adapters.verifyRecoveryReview(db, u.id, other.id, caseId)).rejects.toMatchObject({code: 'RECOVERY_REVIEW_REQUIRED'});
      await db.query(`UPDATE recovery_cases SET status='CLOSED' WHERE id=$1`, [caseId]);
      await expect(adapters.verifyRecoveryReview(db, u.id, d.id, caseId)).rejects.toMatchObject({code: 'RECOVERY_REVIEW_REQUIRED'});
    });

    it('backup readiness: needs a completed, encrypted, recent backup', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await adapters.verifyBackupReadiness(db, u.id, d.id)).ready).toBe(false);
      await addBackup(u.id, d.id, {status: 'FAILED'});
      expect((await adapters.verifyBackupReadiness(db, u.id, d.id)).ready).toBe(false);
      await addBackup(u.id, d.id, {ageHours: 72});
      expect((await adapters.verifyBackupReadiness(db, u.id, d.id)).ready).toBe(false); // too old
      await db.query(`DELETE FROM device_backups WHERE "deviceId"=$1`, [d.id]);
      await addBackup(u.id, d.id, {encrypted: false});
      expect((await adapters.verifyBackupReadiness(db, u.id, d.id)).ready).toBe(false);
      await db.query(`DELETE FROM device_backups WHERE "deviceId"=$1`, [d.id]);
      await addBackup(u.id, d.id);
      expect((await adapters.verifyBackupReadiness(db, u.id, d.id)).ready).toBe(true);
    });

    it('the management attestation adapter always refuses', async () => {
      await expect(adapters.verifyManagementAttestation({}, {})).rejects.toMatchObject({code: 'MANAGEMENT_ATTESTATION_UNAVAILABLE'});
    });

    it('receipt signature: valid P-256 signature passes; a tampered field, another key, or a stale time fails', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {managed: true});
      const {publicKey, privateKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
      await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5)`, [u.id, d.id, publicKey.export({type: 'spki', format: 'pem'}), crypto.randomUUID(), 'a'.repeat(64)]);
      const q = await svc.remoteWipe({userId: u.id, deviceId: d.id, key: KEY(), typedConfirmation: `WIPE ${d.name}`, session: u.req, recoveryCaseId: 'c'});
      const cmd = (await db.query('SELECT * FROM patps_commands WHERE id=$1', [q.commandId])).rows[0];
      const sign = (fields, key = privateKey) => crypto.sign('sha256', Buffer.from(canonical(fields)), {key, dsaEncoding: 'der'}).toString('base64url');
      const executedAt = new Date().toISOString();
      const fields = {commandId: cmd.id, deviceId: d.id, nonce: cmd.nonce, payloadDigest: cmd.payload_digest, success: true, osResult: 'ERASE_COMPLETED', executedAt};
      const body = {success: true, osResult: 'ERASE_COMPLETED', executedAt, signature: sign(fields)};
      await expect(adapters.verifyDeviceReceipt(d.id, cmd, body)).resolves.toBeUndefined();
      await expect(adapters.verifyDeviceReceipt(d.id, cmd, {...body, osResult: 'ERASE_REFUSED'})).rejects.toMatchObject({code: 'RECEIPT_SIGNATURE'}); // signed for different content
      const stranger = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).privateKey;
      await expect(adapters.verifyDeviceReceipt(d.id, cmd, {...body, signature: sign(fields, stranger)})).rejects.toMatchObject({code: 'RECEIPT_SIGNATURE'});
      const old = new Date(Date.now() - 3600 * 1000).toISOString();
      await expect(adapters.verifyDeviceReceipt(d.id, cmd, {...body, executedAt: old, signature: sign({...fields, executedAt: old})})).rejects.toMatchObject({code: 'RECEIPT_SIGNATURE'});
      await db.query(`UPDATE r6_device_keys SET status='revoked' WHERE device_id=$1`, [d.id]);
      await expect(adapters.verifyDeviceReceipt(d.id, cmd, body)).rejects.toMatchObject({code: 'RECEIPT_SIGNATURE'}); // a revoked key signs nothing
    });
  });
});

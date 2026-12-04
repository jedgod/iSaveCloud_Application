/**
 * v10.4: PATPS ARPE (anti-reset protection) on top of R6/R7. Two trust tiers: hardware-key trust (R6/R7) is real; managed trust (Android Device Owner / Apple supervised MDM) is
 * NOT available, so no device can become MANAGED_ACTIVE and the factory-reset restriction cannot be enabled for any real device yet. What does work: owner proof, step-up,
 * tamper/reset signals that quarantine a device (keys, trust and waiting commands revoked, backups held, owner told), reset recovery through a NEW hardware key, and signed policy
 * receipts. Needs RUN_DB_TESTS=1; scratch database only. The device-side signed HTTP path is exercised through its handlers.
 */
const crypto = require('crypto');
const {execSync} = require('child_process');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describeDb('v10.4 PATPS ARPE (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let arpe; let routes;
  const uuid = () => crypto.randomUUID();
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

  async function createUser({mfa = true} = {}) {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Arpe User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, uuid(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, token: signAccessToken({sub: id, email, sid})};
  }
  /** A phone with an R6 key and a fresh R7 trust record. `serial` is stored so the owner can prove it by its last four characters. */
  async function createDevice(userId, {serial = 'RF8M0123ABCD', os = 'Android', enrolled = true} = {}) {
    const id = uuid(); const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}); const fingerprint = uuid();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,"serialNumber",trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,'Galaxy A03s',$5,'verified',NOW())`, [id, userId, `Phone ${id.slice(0, 5)}`, os, serial]);
    if (enrolled) await addKey({id, userId}, kp, fingerprint);
    return {id, userId, kp, fingerprint, sign: (text, key = kp.privateKey) => crypto.sign('sha256', Buffer.from(text), {key, dsaEncoding: 'der'}).toString('base64url')};
  }
  async function addKey(d, kp, fingerprint) {
    await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5)`, [d.userId, d.id, kp.publicKey.export({type: 'spki', format: 'pem'}), fingerprint, 'a'.repeat(64)]);
    await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)
                    ON CONFLICT (device_id) DO UPDATE SET state='verified', attested_at=now(), last_verified_at=now(), r6_key_id=EXCLUDED.r6_key_id`, [d.id, d.userId, uuid()]);
  }
  const stateOf = async (id) => (await db.query(`SELECT new_state FROM arpe_trust_history WHERE device_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1`, [id])).rows[0]?.new_state || null;
  const n = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int c FROM ${table} WHERE ${where}`, params)).rows[0].c;
  const mockRes = () => ({code: 200, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }});
  const callAgent = async (handler, d, content, {sig, raw = JSON.stringify(content)} = {}) => {
    const res = mockRes();
    await handler({verifiedDevice: {deviceId: d.id}, body: {rawBody: raw}, header: (h) => (h === 'x-event-signature' ? (sig === undefined ? d.sign(raw) : sig) : '')}, res);
    return res;
  };
  const signal = (over = {}) => ({signalId: `sig-${uuid()}`, signal: 'HEARTBEAT', confidence: 'LOW', evidenceDigest: sha('evidence'), ...over});
  const provider = (calls = []) => ({enqueueEnrollment: async (d, c) => { calls.push(['enroll', d.id, c]); }, enqueuePolicy: async (d, v) => { calls.push(['policy', d.id, v]); }});
  const markManaged = async (d) => {
    // Test-only stand-in for provider evidence (evidence_source FIXTURE, accepted only because this file enables it; see v108 for the real evaluation path).
    await db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,management_mode,device_state,policy_compliant,verdict,reason,evidence_digest,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE','enterprises/test/devices/dev1','DEVICE_OWNER','ACTIVE',true,'VERIFIED','fixture',$3, now() + interval '30 minutes')`, [d.userId, d.id, 'f'.repeat(64)]);
    await db.query(`INSERT INTO arpe_trust_history (tenant_id,device_id,previous_state,new_state,trust_generation,reason) VALUES ($1,$2,NULL,'MANAGED_ACTIVE',1,'test')`, [d.userId, d.id]);
  };

  beforeAll(async () => {
    execSync('npx tsc -p engines', {cwd: path.resolve(__dirname, '..'), stdio: 'ignore'});
    scratch = await createScratchDatabase('isavecloud_v104_patps_arpe_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v104-patps-arpe'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    arpe = require('../src/patps-engines/arpe-routes'); routes = arpe;
    require('../src/patps-engines/arpe-management').setEvidencePolicy({allowFixture: true});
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
    await as(await createUser(), 'get', '/mobile/activity'); // creates the Activity Log table the owner notice is written to
  }, 300000);
  afterAll(async () => { arpe.setPlatformProvider(null); try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);
  afterEach(() => arpe.setPlatformProvider(null));

  describe('enrollment: owner proof, step-up, and the managed tier that is not available', () => {
    const start = (u, d, proof = {serialLast4: 'ABCD'}) => as(u, 'post', `/arpe/devices/${d.id}/enrollment/start`).send({ownerProof: proof});

    it('needs a sign-in and a fresh step-up; another account gets 404; a wrong proof is refused', async () => {
      const u = await createUser(); const weak = await createUser({mfa: false}); const other = await createUser(); const d = await createDevice(u.id); const dw = await createDevice(weak.id);
      expect((await require('supertest')(app).post(`/api/v1/arpe/devices/${d.id}/enrollment/start`).send({})).status).toBe(401);
      expect([(await start(weak, dw)).status, (await start(weak, dw)).body.code]).toEqual([403, 'FRESH_STEP_UP_REQUIRED']);
      expect((await start(other, d)).status).toBe(404);
      const wrong = await start(u, d, {serialLast4: 'ZZZZ'});
      expect([wrong.status, wrong.body.code]).toEqual([403, 'OWNERSHIP_VERIFICATION_FAILED']);
      expect(await n('arpe_trust_history', 'device_id=$1', [d.id])).toBe(0);
    });

    it('a device with no serial number or IMEI on record cannot be proven, so it is refused; unsupported platforms are refused', async () => {
      const u = await createUser(); const bare = await createDevice(u.id, {serial: null}); const pc = await createDevice(u.id, {os: 'Windows'});
      await db.query(`UPDATE devices SET type='LAPTOP', model='ThinkPad' WHERE id=$1`, [pc.id]);
      expect((await start(u, bare)).body.code).toBe('OWNER_PROOF_UNAVAILABLE');
      expect((await start(u, pc)).body.code).toBe('ARPE_PLATFORM_UNSUPPORTED');
    });

    it('with no platform provider connected, enrollment cannot start and nothing is left half-done', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await start(u, d);
      expect([res.status, res.body.code]).toEqual([503, 'PLATFORM_PROVIDER_UNAVAILABLE']);
      expect(await stateOf(d.id)).toBeNull();
      expect(await n('arpe_enrollment_events', 'device_id=$1', [d.id])).toBe(0);
    });

    it('with a provider it starts (pending), but it can never complete: managed proof is unavailable and a hardware key does not make a device managed', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const calls = [];
      arpe.setPlatformProvider(provider(calls));
      const res = await start(u, d);
      expect([res.status, res.body.status, calls[0][0]]).toEqual([202, 'ENROLLMENT_PENDING', 'enroll']);
      expect(await stateOf(d.id)).toBe('ENROLLMENT_PENDING');
      expect(await n('arpe_enrollment_events', 'device_id=$1', [d.id])).toBe(1);
      const managed = await as(u, 'post', `/arpe/devices/${d.id}/enrollment/complete`).send({proof: {kind: 'MANAGED_PLATFORM'}, attestation: {}});
      expect([managed.status, managed.body.code]).toEqual([503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE']);
      const key = await as(u, 'post', `/arpe/devices/${d.id}/enrollment/complete`).send({proof: {kind: 'HARDWARE_KEY', keyFingerprint: d.fingerprint}, attestation: {}});
      expect([key.status, key.body.code]).toEqual([403, 'INVALID_ENROLLMENT_PROOF']);
      expect(await stateOf(d.id)).toBe('ENROLLMENT_PENDING'); // never MANAGED_ACTIVE
    });

    it('the factory-reset policy cannot be enabled for an unmanaged device, a stolen device, or without a provider', async () => {
      const u = await createUser(); const plain = await createDevice(u.id); const stolen = await createDevice(u.id); const managed = await createDevice(u.id);
      const enable = (d) => as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      expect((await enable(plain)).body.code).toBe('MANAGED_ENROLLMENT_REQUIRED');
      await markManaged(stolen); await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [uuid(), u.id, stolen.id]);
      expect((await enable(stolen)).body.code).toBe('DEVICE_ALREADY_REPORTED_STOLEN');
      await markManaged(managed);
      const noProvider = await enable(managed);
      expect([noProvider.status, noProvider.body.code]).toEqual([503, 'PLATFORM_PROVIDER_UNAVAILABLE']);
      const weak = await createUser({mfa: false}); const dw = await createDevice(weak.id); await markManaged(dw);
      expect((await as(weak, 'post', `/arpe/devices/${dw.id}/anti-reset/enable`).send({})).body.code).toBe('FRESH_STEP_UP_REQUIRED');
    });

    it('for a verified managed device the policy is QUEUED (not confirmed) until the device sends a signed receipt', async () => {
      const u = await createUser(); const d = await createDevice(u.id); await markManaged(d); const calls = [];
      arpe.setPlatformProvider(provider(calls));
      const res = await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      expect([res.status, res.body.status, calls[0][0]]).toEqual([202, 'POLICY_QUEUED_NOT_CONFIRMED', 'policy']);
      expect((await as(u, 'get', `/arpe/devices/${d.id}`)).body.antiReset.status).toBe('queued');
      const receiptId = (await db.query(`SELECT id FROM arpe_platform_policy_receipts WHERE device_id=$1`, [d.id])).rows[0].id;
      const ok = await callAgent(arpe.agentPolicyReceipt(), d, {receiptId, status: 'APPLIED', evidenceDigest: sha('restriction confirmed')});
      expect([ok.code, ok.body.status]).toEqual([200, 'APPLIED']);
      expect((await as(u, 'get', `/arpe/devices/${d.id}`)).body.antiReset.status).toBe('applied');
      expect((await callAgent(arpe.agentPolicyReceipt(), d, {receiptId, status: 'APPLIED', evidenceDigest: sha('again')})).code).toBe(409); // replay
    });

    it('a receipt needs the device\'s own signature and a valid shape, and cannot touch another device\'s policy', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const other = await createDevice(u.id); await markManaged(d); arpe.setPlatformProvider(provider());
      await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      const receiptId = (await db.query(`SELECT id FROM arpe_platform_policy_receipts WHERE device_id=$1`, [d.id])).rows[0].id;
      const body = {receiptId, status: 'APPLIED', evidenceDigest: sha('x')};
      expect((await callAgent(arpe.agentPolicyReceipt(), d, body, {sig: d.sign('something else')})).code).toBe(401);
      expect((await callAgent(arpe.agentPolicyReceipt(), other, body)).code).toBe(409); // another device's signature, another device's id
      expect((await callAgent(arpe.agentPolicyReceipt(), d, {...body, status: 'MAYBE'})).code).toBe(400);
      expect((await db.query(`SELECT status FROM arpe_platform_policy_receipts WHERE id=$1`, [receiptId])).rows[0].status).toBe('QUEUED');
    });
  });

  describe('tamper and reset signals quarantine a device', () => {
    const effects = async (d) => ({
      keys: await n('r6_device_keys', `device_id=$1 AND status='active'`, [d.id]),
      trust: (await db.query('SELECT state FROM r7.device_trust WHERE device_id=$1', [d.id])).rows[0]?.state,
      state: await stateOf(d.id),
      hold: await n('arpe_backup_holds', 'device_id=$1 AND released_at IS NULL', [d.id]),
    });

    it('a heartbeat is recorded and changes nothing', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await callAgent(arpe.agentSignal(), d, signal());
      expect(res.code).toBe(202);
      expect(await n('arpe_management_signals', `device_id=$1 AND signal='HEARTBEAT'`, [d.id])).toBe(1);
      expect(await effects(d)).toEqual({keys: 1, trust: 'verified', state: null, hold: 0});
    });

    it('"management removed" quarantines: keys and trust revoked, waiting commands cancelled, backups held, owner told, audited', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO r7.commands (id,owner_id,device_id,action,request_key,payload,expires_at) VALUES ($1,$2,$3,'REQUEST_LOCATION',$4,'{}'::jsonb, now() + interval '5 minutes')`, [uuid(), u.id, d.id, `k-${uuid()}-${uuid()}`]);
      const res = await callAgent(arpe.agentSignal(), d, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'}));
      expect(res.code).toBe(202);
      expect(await effects(d)).toEqual({keys: 0, trust: 'revoked', state: 'QUARANTINED', hold: 1});
      expect((await db.query(`SELECT state FROM r7.commands WHERE device_id=$1`, [d.id])).rows[0].state).toBe('cancelled');
      expect(await n('arpe_notification_jobs', "tenant_id=$1 AND channel='IN_APP' AND status='PENDING'", [u.id])).toBe(1); // a durable job; the worker delivers it (see v107)
      await require('../src/patps-engines/arpe-phase4').processNotificationJobs(db, {config: () => null});
      expect(await n('mobile_activity_logs', "user_id=$1 AND title='iSaveCloud device security alert'", [u.id])).toBe(1);
      expect(await n('sil_audit_events', `tenant_id=$1 AND action='ARPE_SECURITY_SIGNAL'`, [u.id])).toBe(1);
      // the cut-off device can no longer authenticate its signals
      expect((await callAgent(arpe.agentSignal(), d, signal())).code).toBe(401);
    });

    it('a device cannot assert a reset or an attestation failure about itself, cannot replay a signal id, and must sign what it sends', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      for (const s of ['RESET_SUSPECTED', 'ATTESTATION_FAILED']) expect((await callAgent(arpe.agentSignal(), d, signal({signal: s}))).code).toBe(403);
      const once = signal();
      expect((await callAgent(arpe.agentSignal(), d, once)).code).toBe(202);
      expect((await callAgent(arpe.agentSignal(), d, once)).code).toBe(409);
      expect((await callAgent(arpe.agentSignal(), d, signal(), {sig: d.sign('different text')})).code).toBe(401);
      expect((await callAgent(arpe.agentSignal(), d, signal({confidence: 'CERTAIN'}))).code).toBe(400);
      expect((await callAgent(arpe.agentSignal(), d, signal({evidenceDigest: 'short'}))).code).toBe(400);
      expect(await effects(d)).toEqual({keys: 1, trust: 'verified', state: null, hold: 0});
    });

    it('the owner can report a suspected reset (step-up, not from the device itself, own devices only)', async () => {
      const u = await createUser(); const weak = await createUser({mfa: false}); const other = await createUser(); const d = await createDevice(u.id); const dw = await createDevice(weak.id);
      expect((await as(weak, 'post', `/arpe/devices/${dw.id}/report-reset`).send({})).body.code).toBe('FRESH_STEP_UP_REQUIRED');
      expect((await as(other, 'post', `/arpe/devices/${d.id}/report-reset`).send({})).status).toBe(404);
      expect((await as(u, 'post', `/arpe/devices/${d.id}/report-reset`).set('x-current-device-id', d.id).send({})).body.code).toBe('SAME_DEVICE_RESTRICTED');
      expect(await effects(d)).toEqual({keys: 1, trust: 'verified', state: null, hold: 0});
      const done = await as(u, 'post', `/arpe/devices/${d.id}/report-reset`).send({note: 'wiped by a thief'});
      expect([done.status, done.body.quarantined]).toEqual([202, true]);
      expect(await effects(d)).toEqual({keys: 0, trust: 'revoked', state: 'QUARANTINED', hold: 1});
      expect(await n('sil_audit_events', `tenant_id=$1 AND action='ARPE_OWNER_REPORTED_RESET'`, [u.id])).toBe(1);
    });

    it('history and signals are append-only evidence', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await callAgent(arpe.agentSignal(), d, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'}));
      await expect(db.query(`UPDATE arpe_trust_history SET new_state='MANAGED_ACTIVE' WHERE device_id=$1`, [d.id])).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM arpe_management_signals WHERE device_id=$1`, [d.id])).rejects.toThrow(/append-only/);
    });
  });

  describe('reset recovery', () => {
    /** Quarantine, then the device (after its reset) enrols a NEW hardware key, as it would through the normal enrollment. */
    async function quarantinedThenReenrolled(u, d) {
      await callAgent(arpe.agentSignal(), d, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'}));
      const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}); const fingerprint = uuid();
      await addKey(d, kp, fingerprint);
      return {kp, fingerprint};
    }
    const recover = (u, d, fingerprint, extra = {}) => as(u, 'post', `/arpe/devices/${d.id}/reset-recovery`).send({ownerProof: {serialLast4: 'ABCD'}, newEnrollmentProof: {kind: 'HARDWARE_KEY', keyFingerprint: fingerprint}, newAttestation: {}, ...extra});

    it('after a reset the owner recovers it with step-up, owner proof and a NEW hardware key: old keys go, the new one stays, the generation moves on', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const {fingerprint} = await quarantinedThenReenrolled(u, d);
      const res = await recover(u, d, fingerprint);
      expect([res.status, res.body.status, res.body.trustGeneration]).toEqual([202, 'REENROLLMENT_PENDING', 2]);
      expect(await stateOf(d.id)).toBe('REENROLLMENT_PENDING');
      const keys = (await db.query(`SELECT key_fingerprint, status FROM r6_device_keys WHERE device_id=$1 ORDER BY created_at`, [d.id])).rows;
      expect(keys.map((k) => k.status)).toEqual(['revoked', 'active']);
      expect(keys[1].key_fingerprint).toBe(fingerprint);
      expect((await db.query('SELECT state FROM r7.device_trust WHERE device_id=$1', [d.id])).rows[0].state).toBe('verified'); // the new key's trust is not revoked
      expect(await n('sil_audit_events', `tenant_id=$1 AND action='ARPE_RESET_RECOVERY_VERIFIED'`, [u.id])).toBe(1);
    });

    it('recovery never clears a stolen report: a stolen device stays STOLEN', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [uuid(), u.id, d.id]);
      const {fingerprint} = await quarantinedThenReenrolled(u, d);
      expect((await recover(u, d, fingerprint)).status).toBe(202);
      expect(await stateOf(d.id)).toBe('STOLEN');
      expect(await n('recovery_cases', `"deviceId"=$1 AND status='OPEN'`, [d.id])).toBe(1);
    });

    it('is refused without a new key, with the old key, a wrong fingerprint, managed proof, a wrong owner proof, no step-up, or from the device itself', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await callAgent(arpe.agentSignal(), d, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'}));
      expect((await recover(u, d, d.fingerprint)).body.code).toBe('FRESH_ENROLLMENT_REQUIRED'); // no new key yet, and the old one is revoked
      const {fingerprint} = await quarantinedThenReenrolledAgain(u, d);
      expect((await recover(u, d, d.fingerprint)).body.code).toBe('FRESH_ENROLLMENT_REQUIRED'); // the old key is not proof
      expect((await recover(u, d, uuid())).body.code).toBe('FRESH_ENROLLMENT_REQUIRED');
      const managed = await as(u, 'post', `/arpe/devices/${d.id}/reset-recovery`).send({ownerProof: {serialLast4: 'ABCD'}, newEnrollmentProof: {kind: 'MANAGED_PLATFORM'}, newAttestation: {}});
      expect([managed.status, managed.body.code]).toEqual([503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE']);
      expect((await recover(u, d, fingerprint, {ownerProof: {serialLast4: 'WRNG'}})).body.code).toBe('OWNER_VERIFICATION_FAILED');
      const same = await as(u, 'post', `/arpe/devices/${d.id}/reset-recovery`).set('x-current-device-id', d.id).send({ownerProof: {serialLast4: 'ABCD'}, newEnrollmentProof: {kind: 'HARDWARE_KEY', keyFingerprint: fingerprint}, newAttestation: {}});
      expect(same.body.code).toBe('R6_R7_RECOVERY_AUTHORIZATION_REQUIRED');
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NULL WHERE id=$1`, [u.sid]);
      expect((await recover(u, d, fingerprint)).body.code).toBe('FRESH_STEP_UP_REQUIRED');
      expect(await stateOf(d.id)).toBe('QUARANTINED'); // nothing above changed the state
      async function quarantinedThenReenrolledAgain(user, dev) { const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'}); const fp = uuid(); await addKey(dev, kp, fp); return {fingerprint: fp}; }
    });

    it('a recovery for a device that was never quarantined is refused (a key alone proves nothing)', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await recover(u, d, d.fingerprint);
      expect([res.status, res.body.code]).toEqual([403, 'FRESH_ENROLLMENT_REQUIRED']);
      expect(await stateOf(d.id)).toBeNull();
    });
  });

  it('status is private to the owner and says what is true: unmanaged devices have no anti-reset protection', async () => {
    const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
    const body = (await as(u, 'get', `/arpe/devices/${d.id}`)).body;
    expect([body.platform, body.managed, body.antiReset.status, body.trustState]).toEqual(['ANDROID', false, 'enrollment_required', 'UNENROLLED']);
    expect(body.antiReset.reason).toMatch(/Device Owner/);
    expect((await as(other, 'get', `/arpe/devices/${d.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/arpe/devices/${d.id}`)).status).toBe(401);
  });
});

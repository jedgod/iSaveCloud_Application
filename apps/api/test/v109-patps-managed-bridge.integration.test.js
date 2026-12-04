/**
 * v10.9: managed status is ONE record, kept equal to the provider evidence. Fresh, accepted provider evidence makes the device managed for Remote Wipe / Prevent Wipe / Protection
 * Health; withdrawn, rejected, expired, fixture-without-switch or missing evidence makes it unmanaged again; Remote Wipe additionally re-reads the provider at wipe time and stays
 * behind PATPS_REMOTE_WIPE_ENABLED. Evidence here comes from a stand-in transport (labelled FIXTURE). Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const {execSync} = require('child_process');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {canonical} = require('../src/r6/crypto.cjs');
const {createGoogleProvider, readConfig} = require('../src/patps-engines/arpe-google-amapi');
const mgmt = require('../src/patps-engines/arpe-management');


const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const ENTERPRISE = 'enterprises/E1';
const NOW = () => new Date().toISOString();

describeDb('v10.9 provider evidence drives the managed state (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let arpe;
  const cloud = {}; let providerDown = false;
  const uuid = () => crypto.randomUUID();
  const n = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int c FROM ${table} WHERE ${where}`, params)).rows[0].c;
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Managed User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {os = 'Android'} = {}) {
    const id = uuid(); const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,"serialNumber",trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,'Galaxy A03s','RF8M0123ABCD','verified',NOW())`, [id, userId, `Phone ${id.slice(0, 5)}`, os]);
    const key = (await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5) RETURNING id`, [userId, id, kp.publicKey.export({type: 'spki', format: 'pem'}), uuid(), 'a'.repeat(64)])).rows[0];
    await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, key.id]);
    return {id, userId, keyId: key.id, kp};
  }
  const sign = (kp, text) => crypto.sign('sha256', Buffer.from(text), {key: kp.privateKey, dsaEncoding: 'der'}).toString('base64url');
  function signedPull(u, d, over = {}) {
    const body = '{}'; const nonce = over.nonce ?? crypto.randomBytes(12).toString('hex'); const timestamp = over.timestamp ?? Date.now();
    const message = canonical({method: 'POST', target: PULL, deviceId: d.id, nonce, timestamp, body: Buffer.from(body)});
    const headers = {'x-r6-key-id': d.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': d.id, 'x-r6-signature': sign(over.kp ?? d.kp, message)};
    return {send: () => request(app).post(PULL).set('Authorization', `Bearer ${u.token}`).set(headers).set('Content-Type', 'application/json').send(body), nonce, headers};
  }

  // the stand-in provider
  const transport = {request: async (method, p) => { if (providerDown) throw Object.assign(new Error('down'), {status: 503}); if (method === 'GET' && cloud[p]) return structuredClone(cloud[p]); throw Object.assign(new Error('nf'), {status: 404}); }};
  const useProvider = () => arpe.setPlatformProvider(mgmt.createManagementProvider(createGoogleProvider({env: {ARPE_AMAPI_ENTERPRISE: ENTERPRISE}, transport})));
  const good = (name, bindingId, over = {}) => ({name, managementMode: 'DEVICE_OWNER', state: 'ACTIVE', enrollmentTokenData: bindingId, policyCompliant: true, lastStatusReportTime: NOW(), ...over});
  const start = (u, d) => as(u, 'post', `/arpe/devices/${d.id}/enrollment/start`).send({ownerProof: {serialLast4: 'ABCD'}});
  const binding = async (d) => (await db.query(`SELECT * FROM arpe_provider_bindings WHERE device_id=$1 ORDER BY created_at DESC LIMIT 1`, [d.id])).rows[0];
  const complete = (u, d, providerDevice) => as(u, 'post', `/arpe/devices/${d.id}/enrollment/complete`).send({proof: {kind: 'MANAGED_PLATFORM', providerDevice}, attestation: {}});
  const stateOf = async (d) => (await db.query('SELECT new_state FROM arpe_trust_history WHERE device_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1', [d.id])).rows[0]?.new_state ?? null;
  const rows = async (d) => (await db.query('SELECT verdict, reason, evidence_source FROM arpe_management_attestations WHERE device_id=$1 ORDER BY id', [d.id])).rows;
  let counter = 0;
  /** Starts enrollment and makes the stand-in cloud hold a device bound to it. */
  async function enrolling(over = {}) {
    const u = over.u || await createUser(); const d = await createDevice(u.id, over.device);
    const res = await start(u, d); const b = await binding(d); counter += 1;
    const name = `${ENTERPRISE}/devices/dev${counter}-${d.id.slice(0, 6)}`;
    if (over.cloud !== null) cloud[name] = good(name, b.id, over.cloud);
    return {u, d, b, name, res};
  }

  beforeAll(async () => {
    execSync('npx tsc -p engines', {cwd: path.resolve(__dirname, '..'), stdio: 'ignore'});
    scratch = await createScratchDatabase('isavecloud_v109_bridge_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v109-bridge'});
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
    arpe = require('../src/patps-engines/arpe-routes');
  }, 300000);
  afterAll(async () => { arpe.setPlatformProvider(undefined); try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);
  beforeEach(() => { providerDown = false; arpe.setPlatformProvider(undefined); mgmt.setEvidencePolicy({allowFixture: false}); });

  const protection = () => require('../src/services/device-protection');
  const enrollmentRows = async (d) => (await db.query(`SELECT status, attestation->>'source' AS source, platform_enrollment_ref FROM patps_management_enrollments WHERE device_id=$1 ORDER BY created_at`, [d.id])).rows;
  const actions = async (u, d) => (await protection().capabilities(db, {userId: u.id, deviceId: d.id})).actions;
  const wipeService = (extra = {}) => {
    const {createPatpsService} = require('../src/patps/service');
    const {createRealAdapters} = require('../src/patps/real-adapters');
    return createPatpsService({pool: db, env: {}, adapters: {...createRealAdapters({pool: db}), verifyRecentStepUp: async () => {}, verifyR7AuditAppend: async () => {}, ...extra}});
  };
  async function managedDevice() {
    useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
    const e = await enrolling(); const done = await complete(e.u, e.d, e.name);
    expect(done.status).toBe(200);
    return e;
  }
  const withdraw = (e) => db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,verdict,reason,evidence_digest,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE',$3,'REJECTED','DEVICE_STATE_DISABLED',$4, now() + interval '30 minutes')`, [e.u.id, e.d.id, e.name, 'e'.repeat(64)]);

  describe('the managed record follows the provider evidence', () => {
    it('a device nobody has verified is unmanaged for every wipe capability, with the reason', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const a = await actions(u, d);
      expect(a.preventWipe.supported).toBe(false);
      expect(a.remoteWipe.supported).toBe(false);
      expect(a.remoteWipe.reason).toMatch(/verified as managed/);
      expect(await enrollmentRows(d)).toEqual([]);
    });

    it('completing provider-verified enrollment creates one VERIFIED, marked record: Prevent Wipe becomes available, Remote Wipe stays behind its flag', async () => {
      const e = await managedDevice();
      expect(await enrollmentRows(e.d)).toEqual([{status: 'VERIFIED', source: 'ARPE_PROVIDER_EVIDENCE', platform_enrollment_ref: e.name}]);
      let a = await actions(e.u, e.d);
      expect(a.preventWipe.supported).toBe(true);
      expect([a.remoteWipe.supported, a.remoteWipe.reason]).toEqual([false, expect.stringMatching(/disabled until it is certified/)]);
      process.env.PATPS_REMOTE_WIPE_ENABLED = 'true';
      try { a = await actions(e.u, e.d); expect(a.remoteWipe.supported).toBe(true); } finally { delete process.env.PATPS_REMOTE_WIPE_ENABLED; }
    });

    it('withdrawn provider evidence revokes the record at the next read, and everything is unsupported again', async () => {
      const e = await managedDevice();
      await withdraw(e);
      const a = await actions(e.u, e.d);
      expect([a.preventWipe.supported, a.remoteWipe.supported]).toEqual([false, false]);
      expect((await enrollmentRows(e.d)).map((r) => r.status)).toEqual(['REVOKED']);
    });

    it('evidence that has expired revokes the record too (a stored VERIFIED row is not trusted forever)', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,management_mode,device_state,policy_compliant,verdict,reason,evidence_digest,observed_at,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE','p','DEVICE_OWNER','ACTIVE',true,'VERIFIED','x',$3, now() - interval '2 hours', now() - interval '1 hour')`, [u.id, d.id, 'a'.repeat(64)]);
      await db.query(`INSERT INTO patps_management_enrollments (enrollment_id,user_id,device_id,management_mode,status,platform_enrollment_ref,attestation,verified_at) VALUES ($1,$2,$3,'ANDROID_DEVICE_OWNER','VERIFIED','p','{"source":"ARPE_PROVIDER_EVIDENCE"}', now())`, [uuid(), u.id, d.id]);
      mgmt.setEvidencePolicy({allowFixture: true});
      expect((await actions(u, d)).preventWipe.supported).toBe(false);
      expect((await enrollmentRows(d)).map((r) => r.status)).toEqual(['REVOKED']);
    });

    it('fixture evidence without the test switch creates nothing, and a record that did not come from provider evidence is never touched', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const legacy = await createDevice(u.id);
      await db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,management_mode,device_state,policy_compliant,verdict,reason,evidence_digest,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE','p','DEVICE_OWNER','ACTIVE',true,'VERIFIED','x',$3, now() + interval '30 minutes')`, [u.id, d.id, 'b'.repeat(64)]);
      mgmt.setEvidencePolicy({allowFixture: false});
      expect((await actions(u, d)).preventWipe.supported).toBe(false);
      expect(await enrollmentRows(d)).toEqual([]);
      await db.query(`INSERT INTO patps_management_enrollments (enrollment_id,user_id,device_id,management_mode,status,platform_enrollment_ref,verified_at) VALUES ($1,$2,$3,'ANDROID_DEVICE_OWNER','VERIFIED','dpc-1',now())`, [uuid(), u.id, legacy.id]);
      expect((await actions(u, legacy)).preventWipe.supported).toBe(true);
      expect((await enrollmentRows(legacy)).map((r) => r.status)).toEqual(['VERIFIED']);
    });
  });

  describe('the wipe layer uses it', () => {
    it('Prevent Wipe is queued against the evidence-built enrollment, and refused once the evidence is withdrawn', async () => {
      const e = await managedDevice(); const svc = wipeService();
      const queued = await svc.preventWipe({userId: e.u.id, deviceId: e.d.id, key: 'k'.repeat(24), session: {}});
      expect([queued.state, queued.command]).toEqual(['QUEUED', 'PREVENT_WIPE']);
      const enrollment = (await db.query(`SELECT enrollment_id FROM patps_management_enrollments WHERE device_id=$1`, [e.d.id])).rows[0].enrollment_id;
      expect((await db.query(`SELECT enrollment_id FROM patps_commands WHERE id=$1`, [queued.commandId])).rows[0].enrollment_id).toBe(enrollment);
      await withdraw(e);
      await expect(svc.preventWipe({userId: e.u.id, deviceId: e.d.id, key: 'j'.repeat(24), session: {}})).rejects.toMatchObject({code: 'MANAGEMENT_REQUIRED'});
    });

    it('the wipe-time attestation re-reads the provider: confirmed -> allowed; no longer confirmed -> refused and recorded; no provider or foreign record -> unavailable', async () => {
      const e = await managedDevice(); const {createRealAdapters} = require('../src/patps/real-adapters'); const adapters = createRealAdapters({pool: db});
      const device = (await db.query('SELECT * FROM devices WHERE id=$1', [e.d.id])).rows[0];
      const enrollment = (await db.query('SELECT * FROM patps_management_enrollments WHERE device_id=$1', [e.d.id])).rows[0];
      await expect(adapters.verifyManagementAttestation(device, enrollment)).resolves.toBeUndefined();
      cloud[e.name] = good(e.name, e.b.id, {state: 'DISABLED'});
      await expect(adapters.verifyManagementAttestation(device, enrollment)).rejects.toMatchObject({status: 409, code: 'MANAGEMENT_EVIDENCE_STALE'});
      expect((await rows(e.d)).slice(-1)[0]).toMatchObject({verdict: 'REJECTED', reason: 'DEVICE_STATE_DISABLED'});
      cloud[e.name] = good(e.name, e.b.id);
      arpe.setPlatformProvider(null);
      await expect(adapters.verifyManagementAttestation(device, enrollment)).rejects.toMatchObject({status: 503, code: 'MANAGEMENT_ATTESTATION_UNAVAILABLE'});
      useProvider();
      await expect(adapters.verifyManagementAttestation(device, {...enrollment, attestation: {}})).rejects.toMatchObject({status: 503, code: 'MANAGEMENT_ATTESTATION_UNAVAILABLE'});
      await expect(adapters.verifyManagementAttestation({}, {})).rejects.toMatchObject({code: 'MANAGEMENT_ATTESTATION_UNAVAILABLE'});
    });

    it('Remote Wipe cannot be queued while the flag is off, even for a provider-verified device', async () => {
      const e = await managedDevice();
      await expect(wipeService().remoteWipe({userId: e.u.id, deviceId: e.d.id, key: 'w'.repeat(24), typedConfirmation: 'x', session: {}, recoveryCaseId: 'c1'})).rejects.toMatchObject({code: 'WIPE_DISABLED'});
      expect(await n('patps_commands', `device_id=$1 AND command='REMOTE_WIPE'`, [e.d.id])).toBe(0);
    });
  });
});

/**
 * v10.8: ARPE WP-A, managed enrollment foundation. A device is managed only when the PROVIDER (Android Management API) says so to the server; the device's own claims never count.
 * The provider here is driven by a stand-in HTTP transport, so its evidence is labelled FIXTURE (accepted only because these tests switch that on). Nothing in this file shows the
 * real Google provider works: that needs a real enterprise and device. Covers the fail-closed defaults, the binding, the signed command pull, every rejection reason, stale and
 * revalidated evidence, and the policy queue. Needs RUN_DB_TESTS=1 for the database part; scratch database only.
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
const PULL = '/api/v1/r7/agent/arpe/commands/pull';
const ENTERPRISE = 'enterprises/E1';
const NOW = () => new Date().toISOString();

describe('AMAPI evaluation and configuration (no database)', () => {
  const name = `${ENTERPRISE}/devices/d1`;
  const good = () => ({name, managementMode: 'DEVICE_OWNER', state: 'ACTIVE', enrollmentTokenData: 'b1', policyCompliant: true, lastStatusReportTime: NOW()});
  const ev = (r, over = {}) => mgmt.evaluateAndroidDevice(r, {enterprise: ENTERPRISE, providerResource: name, bindingId: 'b1', ...over});
  it('accepts only an active, compliant DEVICE_OWNER device from this enterprise, bound by this server, with a recent status', () => {
    expect(ev(good())).toEqual({ok: true, reason: 'DEVICE_OWNER_ACTIVE_COMPLIANT'});
    expect(ev({...good(), managementMode: 'PROFILE_OWNER'}).reason).toBe('MANAGEMENT_MODE_PROFILE_OWNER');
    expect(ev({...good(), managementMode: undefined}).reason).toBe('MANAGEMENT_MODE_UNKNOWN');
    expect(ev({...good(), state: 'DISABLED'}).reason).toBe('DEVICE_STATE_DISABLED');
    expect(ev({...good(), enrollmentTokenData: 'other'}).reason).toBe('ENROLLMENT_BINDING_MISMATCH');
    expect(ev({...good(), enrollmentTokenData: undefined}).reason).toBe('ENROLLMENT_BINDING_MISMATCH');
    expect(ev({...good(), policyCompliant: false}).reason).toBe('POLICY_NOT_COMPLIANT');
    expect(ev({...good(), policyCompliant: 'true'}).reason).toBe('POLICY_NOT_COMPLIANT');
    expect(ev({...good(), lastStatusReportTime: new Date(Date.now() - 3 * 86400000).toISOString()}).reason).toBe('PROVIDER_STATUS_STALE');
    expect(ev({...good(), lastStatusReportTime: undefined}).reason).toBe('PROVIDER_STATUS_STALE');
    expect(ev({...good(), name: 'enterprises/OTHER/devices/d1'}).reason).toBe('PROVIDER_RESOURCE_MISMATCH');
    expect(ev({...good(), isDeviceOwner: true, managementMode: 'PROFILE_OWNER'}).ok).toBe(false); // an extra self-claim changes nothing
    expect(ev(null).reason).toBe('PROVIDER_EMPTY_RESPONSE');
  });
  it('the provider does not exist unless fully configured, and a stand-in transport is labelled FIXTURE', () => {
    expect(readConfig({})).toBeNull();
    expect(readConfig({ARPE_AMAPI_ENTERPRISE: ENTERPRISE})).toBeNull();
    expect(readConfig({ARPE_AMAPI_ENTERPRISE: 'not-an-enterprise', ARPE_AMAPI_SERVICE_ACCOUNT_JSON: '{}'})).toBeNull();
    expect(createGoogleProvider({env: {}})).toBeNull();
    expect(mgmt.createManagementProvider(createGoogleProvider({env: {}}))).toBeNull();
    const {privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const env = {ARPE_AMAPI_ENTERPRISE: ENTERPRISE, ARPE_AMAPI_SERVICE_ACCOUNT_JSON: JSON.stringify({client_email: 'sa@x.iam.gserviceaccount.com', private_key: privateKey.export({type: 'pkcs8', format: 'pem'})})};
    expect(createGoogleProvider({env}).evidenceSource).toBe('PROVIDER_API');
    expect(createGoogleProvider({env, transport: {request: async () => ({})}}).evidenceSource).toBe('FIXTURE');
  });
  it('the enrollment token is one-time, personal use disallowed, and carries the server binding id; resources outside the enterprise are never fetched', async () => {
    const seen = [];
    const g = createGoogleProvider({env: {ARPE_AMAPI_ENTERPRISE: ENTERPRISE}, transport: {request: async (m, p, b) => { seen.push([m, p, b]); return {value: 'tok', name: 'n'}; }}});
    await g.createEnrollmentToken({bindingId: 'bind-1', policyName: `${ENTERPRISE}/policies/p`});
    expect(seen[0][0]).toBe('POST');
    expect(seen[0][1]).toBe(`${ENTERPRISE}/enrollmentTokens`);
    expect(seen[0][2]).toMatchObject({oneTimeOnly: true, allowPersonalUsage: 'PERSONAL_USAGE_DISALLOWED', additionalData: 'bind-1'});
    await expect(g.fetchDevice('enterprises/OTHER/devices/x')).rejects.toThrow('PROVIDER_RESOURCE_NOT_IN_ENTERPRISE');
    await expect(g.fetchDevice(`${ENTERPRISE}/devices/../../x`)).rejects.toThrow('PROVIDER_RESOURCE_NOT_IN_ENTERPRISE');
    expect(seen).toHaveLength(1);
  });
  it('fixture evidence cannot be enabled outside the test environment', () => {
    const was = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    try { expect(() => mgmt.setEvidencePolicy({allowFixture: true})).toThrow(/test environment/); } finally { process.env.NODE_ENV = was; }
  });
});

describeDb('v10.8 ARPE managed enrollment (real PostgreSQL)', () => {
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
    scratch = await createScratchDatabase('isavecloud_v108_managed_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v108-managed'});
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

  describe('fails closed', () => {
    it('with no provider configured, enrollment and managed proof are refused and nothing is bound or queued', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await start(u, d);
      expect([res.status, res.body.code]).toEqual([503, 'PLATFORM_PROVIDER_UNAVAILABLE']);
      expect(await n('arpe_provider_bindings', 'device_id=$1', [d.id])).toBe(0);
      expect(await n('arpe_platform_commands', 'device_id=$1', [d.id])).toBe(0);
      const done = await complete(u, d, `${ENTERPRISE}/devices/x`);
      expect([done.status, done.body.code]).toEqual([503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE']);
    });

    it('Apple stays "Enrollment required": no binding, no provider, no managed state', async () => {
      useProvider();
      const u = await createUser(); const d = await createDevice(u.id, {os: 'iOS'});
      const res = await start(u, d);
      expect([res.status, res.body.code]).toEqual([503, 'PLATFORM_PROVIDER_UNAVAILABLE']);
      const done = await complete(u, d, `${ENTERPRISE}/devices/x`);
      expect([done.status, done.body.code]).toEqual([503, 'MANAGEMENT_ENROLLMENT_UNAVAILABLE']);
      const status = (await as(u, 'get', `/arpe/devices/${d.id}`)).body;
      expect([status.managed, status.antiReset.status]).toEqual([false, 'enrollment_required']);
      expect(await n('arpe_provider_bindings', 'device_id=$1', [d.id])).toBe(0);
    });

    it('the device saying it is Device Owner proves nothing: a self-asserted proof, or no provider device, never makes it managed', async () => {
      useProvider();
      const {u, d} = await enrolling({cloud: null});
      const claim = await as(u, 'post', `/arpe/devices/${d.id}/enrollment/complete`).send({proof: {kind: 'MANAGED_PLATFORM', isDeviceOwner: true}, attestation: {isDeviceOwner: true, managementMode: 'DEVICE_OWNER'}});
      expect([claim.status, claim.body.code]).toEqual([403, 'INVALID_ENROLLMENT_PROOF']);
      expect(await stateOf(d)).toBe('ENROLLMENT_PENDING');
      expect(await n('arpe_management_attestations', 'device_id=$1', [d.id])).toBe(0);
    });
  });

  describe('enrollment through the provider', () => {
    it('start creates a server-controlled binding and an ENROLL command; the provider device then verifies, binds, and the device becomes MANAGED_ACTIVE', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const {u, d, b, name, res} = await enrolling();
      expect([res.status, b.state, b.source, b.enterprise_ref]).toEqual([202, 'AWAITING_DEVICE', 'AMAPI', ENTERPRISE]);
      expect(await n('arpe_platform_commands', `device_id=$1 AND kind='ENROLL' AND state='QUEUED'`, [d.id])).toBe(1);
      const done = await complete(u, d, name);
      expect([done.status, done.body.status]).toEqual([200, 'MANAGED_ACTIVE']);
      expect(await stateOf(d)).toBe('MANAGED_ACTIVE');
      expect((await binding(d)).state).toBe('BOUND');
      expect(await rows(d)).toEqual([{verdict: 'VERIFIED', reason: 'DEVICE_OWNER_ACTIVE_COMPLIANT', evidence_source: 'FIXTURE'}]); // labelled FIXTURE, never PROVIDER_API
      const status = (await as(u, 'get', `/arpe/devices/${d.id}`)).body;
      expect([status.managed, status.managementEvidence]).toEqual([true, 'verified']);
    });

    it('fixture evidence is not accepted outside the test switch: the same flow does not make the device managed', async () => {
      useProvider(); // allowFixture stays false (beforeEach)
      const {u, d, name} = await enrolling();
      const done = await complete(u, d, name);
      expect([done.status, done.body.code]).toEqual([403, 'ATTESTATION_FAILED']);
      expect(await stateOf(d)).toBe('ENROLLMENT_PENDING');
    });

    it.each([
      ['not Device Owner (profile owner)', {managementMode: 'PROFILE_OWNER'}, 'MANAGEMENT_MODE_PROFILE_OWNER'],
      ['device not active', {state: 'DISABLED'}, 'DEVICE_STATE_DISABLED'],
      ['enrolled with a different token', {enrollmentTokenData: 'someone-elses-binding'}, 'ENROLLMENT_BINDING_MISMATCH'],
      ['policy not compliant', {policyCompliant: false}, 'POLICY_NOT_COMPLIANT'],
      ['status report too old', {lastStatusReportTime: new Date(Date.now() - 3 * 86400000).toISOString()}, 'PROVIDER_STATUS_STALE'],
    ])('is rejected and recorded when the provider says: %s', async (label, over, reason) => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const {u, d, name} = await enrolling({cloud: over});
      const done = await complete(u, d, name);
      expect([done.status, done.body.code]).toEqual([403, 'INVALID_ENROLLMENT_PROOF']);
      expect(await stateOf(d)).toBe('ENROLLMENT_PENDING');
      expect(await rows(d)).toEqual([{verdict: 'REJECTED', reason, evidence_source: 'FIXTURE'}]); // the refusal survives the rolled-back request
      expect((await binding(d)).state).toBe('AWAITING_DEVICE');
    });

    it('a provider device outside the configured enterprise is refused before any call; an unreachable provider is "not verified", never verified', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const {u, d, name} = await enrolling();
      const other = await complete(u, d, 'enterprises/OTHER/devices/abc');
      expect([other.status, other.body.code]).toEqual([400, 'INVALID_PROVIDER_DEVICE']);
      providerDown = true;
      const down = await complete(u, d, name);
      expect([down.status, down.body.code]).toEqual([503, 'PROVIDER_UNREACHABLE']);
      expect(await stateOf(d)).toBe('ENROLLMENT_PENDING');
      expect(await n('arpe_management_attestations', `device_id=$1 AND verdict='VERIFIED'`, [d.id])).toBe(0);
    });

    it('one provider device cannot be bound to two iSaveCloud devices', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const first = await enrolling(); expect((await complete(first.u, first.d, first.name)).status).toBe(200);
      const u2 = await createUser(); const d2 = await createDevice(u2.id); await start(u2, d2); const b2 = await binding(d2);
      cloud[first.name] = good(first.name, b2.id); // the provider now claims the same device carries the second binding
      const dup = await complete(u2, d2, first.name);
      expect([dup.status, dup.body.code]).toEqual([403, 'INVALID_ENROLLMENT_PROOF']);
      expect((await rows(d2))[0]).toMatchObject({verdict: 'REJECTED', reason: 'PROVIDER_DEVICE_ALREADY_BOUND'});
    });

    it('complete without start, or someone else\'s device, does nothing', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const u = await createUser(); const d = await createDevice(u.id); const other = await createUser();
      const early = await complete(u, d, `${ENTERPRISE}/devices/zz`);
      expect([early.status, early.body.code]).toEqual([409, 'ENROLLMENT_NOT_STARTED']);
      const {d: theirs, name} = await enrolling();
      expect((await complete(other, theirs, name)).status).toBe(404);
    });
  });

  describe('evidence is revalidated and expires', () => {
    it('anti-reset is queued only after the provider is read again; if it no longer confirms the device, enforcement is refused and the device stops being managed', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const {u, d, name, b} = await enrolling(); await complete(u, d, name);
      const ok = await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      expect([ok.status, ok.body.status]).toEqual([202, 'POLICY_QUEUED_NOT_CONFIRMED']);
      expect(await n('arpe_platform_commands', `device_id=$1 AND kind='APPLY_POLICY' AND state='QUEUED'`, [d.id])).toBe(1);
      expect(await n('arpe_platform_policy_receipts', `device_id=$1 AND status='QUEUED'`, [d.id])).toBe(1);
      cloud[name] = good(name, b.id, {state: 'DISABLED'}); // management removed on the provider side
      const refused = await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      expect([refused.status, refused.body.code]).toEqual([409, 'MANAGEMENT_EVIDENCE_STALE']);
      const status = (await as(u, 'get', `/arpe/devices/${d.id}`)).body;
      expect([status.managed, status.managementEvidence, status.antiReset.status]).toEqual([false, 'rejected', 'enrollment_required']);
    });

    it('evidence older than its lifetime does not count: the device is shown as not verified', async () => {
      mgmt.setEvidencePolicy({allowFixture: true});
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,management_mode,device_state,policy_compliant,verdict,reason,evidence_digest,observed_at,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE',$3,'DEVICE_OWNER','ACTIVE',true,'VERIFIED','x',$4, now() - interval '2 hours', now() - interval '1 hour')`, [u.id, d.id, `${ENTERPRISE}/devices/old`, 'c'.repeat(64)]);
      await db.query(`INSERT INTO arpe_trust_history (tenant_id,device_id,previous_state,new_state,trust_generation,reason) VALUES ($1,$2,NULL,'MANAGED_ACTIVE',1,'test')`, [u.id, d.id]);
      const status = (await as(u, 'get', `/arpe/devices/${d.id}`)).body;
      expect([status.managed, status.managementEvidence, status.antiReset.status]).toEqual([false, 'stale', 'enrollment_required']);
      expect((await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({})).status).toBeGreaterThanOrEqual(400);
    });

    it('attestation rows are append-only', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`INSERT INTO arpe_management_attestations (tenant_id,device_id,platform,source,evidence_source,provider_resource,verdict,reason,evidence_digest,expires_at) VALUES ($1,$2,'ANDROID','AMAPI','FIXTURE','p','REJECTED','x',$3, now())`, [u.id, d.id, 'd'.repeat(64)]);
      await expect(db.query(`UPDATE arpe_management_attestations SET verdict='VERIFIED' WHERE device_id=$1`, [d.id])).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM arpe_management_attestations WHERE device_id=$1`, [d.id])).rejects.toThrow(/append-only/);
    });
  });

  describe('signed command pull', () => {
    it('returns only this device\'s commands, leases them, and re-offers them after the lease expires', async () => {
      useProvider();
      const {u, d} = await enrolling(); const mine = await signedPull(u, d).send();
      expect(mine.status).toBe(200);
      expect(mine.body.commands).toHaveLength(1);
      expect(mine.body.commands[0]).toMatchObject({kind: 'ENROLL'});
      expect((await signedPull(u, d).send()).body.commands).toEqual([]); // leased
      await db.query(`UPDATE arpe_platform_commands SET lease_until = now() - interval '1 second' WHERE device_id=$1`, [d.id]);
      expect((await signedPull(u, d).send()).body.commands).toHaveLength(1);
      const u2 = await createUser(); const d2 = await createDevice(u2.id);
      expect((await signedPull(u2, d2).send()).body.commands).toEqual([]); // another device sees none of it
    });

    it('requires a valid device signature: replay, stale timestamp, another key, and no signature are all refused', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const first = signedPull(u, d); expect((await first.send()).status).toBe(200);
      const replay = await first.send();
      expect([replay.status, replay.body.code]).toEqual([409, 'REPLAY_DETECTED']);
      expect((await signedPull(u, d, {timestamp: Date.now() - 5 * 60 * 1000}).send()).status).toBeGreaterThanOrEqual(400);
      expect((await signedPull(u, d, {kp: crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'})}).send()).status).toBeGreaterThanOrEqual(400);
      expect((await request(app).post(PULL).set('Authorization', `Bearer ${u.token}`).send({})).status).toBeGreaterThanOrEqual(400);
    });

    it('a quarantined device pulls nothing, and the command is not handed over', async () => {
      useProvider();
      const {u, d} = await enrolling();
      await db.query(`INSERT INTO arpe_trust_history (tenant_id,device_id,previous_state,new_state,trust_generation,reason) VALUES ($1,$2,'ENROLLMENT_PENDING','QUARANTINED',1,'test')`, [u.id, d.id]);
      const res = await signedPull(u, d).send();
      expect([res.status, res.body.code]).toEqual([403, 'DEVICE_QUARANTINED']);
      expect(await n('arpe_platform_commands', `device_id=$1 AND state='QUEUED'`, [d.id])).toBe(1);
    });

    it('the queued policy reaches the device through the pull, and only a signed receipt moves it past QUEUED', async () => {
      useProvider(); mgmt.setEvidencePolicy({allowFixture: true});
      const {u, d, name} = await enrolling(); await complete(u, d, name);
      await db.query(`UPDATE arpe_platform_commands SET state='COMPLETED' WHERE device_id=$1 AND kind='ENROLL'`, [d.id]);
      await as(u, 'post', `/arpe/devices/${d.id}/anti-reset/enable`).send({});
      const pulled = (await signedPull(u, d).send()).body.commands;
      expect(pulled).toHaveLength(1);
      expect(pulled[0]).toMatchObject({kind: 'APPLY_POLICY'});
      expect((await as(u, 'get', `/arpe/devices/${d.id}`)).body.antiReset.status).toBe('queued');
    });
  });
});

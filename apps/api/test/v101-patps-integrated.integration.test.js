/**
 * v10.1: PATPS (integrated). The ownership state follows the real recovery case (it never opens or closes one), capability claims are never "verified" unless the R7
 * trust record says so, the agent report is strict, the evidence snapshot is sealed and owner-only, and revoking device access cuts the key, the trust and the waiting
 * commands. Recent MFA is required for the snapshot and the revoke. Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

describe('PATPS state machine (pure)', () => {
  const {TRANSITIONS, STATES, canonical} = require('../src/services/patps');
  it('every listed target is a known state, and REVOKED is terminal', () => {
    for (const [from, targets] of Object.entries(TRANSITIONS)) { expect(STATES).toContain(from); targets.forEach((t) => expect(STATES).toContain(t)); }
    expect(TRANSITIONS.REVOKED).toEqual([]);
  });
  it('canonical JSON is key-order independent', () => { expect(canonical({b: 1, a: [2, {d: 1, c: 2}]})).toBe(canonical({a: [2, {c: 2, d: 1}], b: 1})); });
});

describeDb('v10.1 PATPS integrated (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let patps;
  async function createUser({mfa = true} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Patps User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`,
      [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId, {enrolled = false} = {}) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','Android','Galaxy A03s','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    if (enrolled) {
      await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, crypto.randomUUID()]);
      await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android','pem',$3,$4)`, [userId, id, crypto.randomUUID(), 'a'.repeat(64)]);
    }
    return id;
  }
  const addCase = (userId, deviceId, status = 'OPEN', type = 'STOLEN') => db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,$4,$5)`, [crypto.randomUUID(), userId, deviceId, type, status]);
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const overview = async (u, d) => (await as(u, 'get', `/patps/devices/${d}`)).body;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v101_patps_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v101-patps'});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    patps = require('../src/services/patps');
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

  describe('ownership state follows the recovery case', () => {
    it('a device with no case is ACTIVE, and reading creates the record once', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const body = await overview(u, d);
      expect([body.ownership.state, body.reported, body.recoveryCase]).toEqual(['ACTIVE', false, null]);
      const again = await overview(u, d);
      expect(again.ownership.version).toBe(body.ownership.version);
      expect((await db.query('SELECT 1 FROM patps_device_ownership WHERE device_id=$1', [d])).rowCount).toBe(1);
    });

    it('an open STOLEN case makes it STOLEN_REPORTED; recovering the case makes it RECOVERED, closing it ACTIVE again; the case is never changed', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await overview(u, d);
      await addCase(u.id, d, 'LOST_MODE_ACTIVE', 'STOLEN');
      let body = await overview(u, d);
      expect([body.ownership.state, body.reported, body.recoveryCase.type]).toEqual(['STOLEN_REPORTED', true, 'STOLEN']);
      await db.query(`UPDATE recovery_cases SET status='RECOVERED' WHERE "deviceId"=$1`, [d]);
      expect((await overview(u, d)).ownership.state).toBe('RECOVERED');
      await db.query(`UPDATE recovery_cases SET status='CLOSED' WHERE "deviceId"=$1`, [d]);
      body = await overview(u, d);
      expect([body.ownership.state, body.reported]).toEqual(['ACTIVE', false]);
      expect((await db.query(`SELECT status FROM recovery_cases WHERE "deviceId"=$1`, [d])).rows[0].status).toBe('CLOSED'); // PATPS only reads cases
    });

    it('a MISSING case escalates to STOLEN, but a stolen device never drops back to missing', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await addCase(u.id, d, 'OPEN', 'MISSING');
      expect((await overview(u, d)).ownership.state).toBe('MISSING_REPORTED');
      await db.query(`UPDATE recovery_cases SET type='STOLEN' WHERE "deviceId"=$1`, [d]);
      expect((await overview(u, d)).ownership.state).toBe('STOLEN_REPORTED');
      await db.query(`UPDATE recovery_cases SET type='MISSING' WHERE "deviceId"=$1`, [d]);
      expect((await overview(u, d)).ownership.state).toBe('STOLEN_REPORTED');
    });

    it('a dispute or revocation decided elsewhere is not overwritten, and every change is in the R7 audit chain', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await overview(u, d);
      await db.query(`UPDATE patps_device_ownership SET state='DISPUTED' WHERE device_id=$1`, [d]);
      await addCase(u.id, d, 'OPEN', 'STOLEN');
      expect((await overview(u, d)).ownership.state).toBe('DISPUTED');
      const chain = await db.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1`, [d]);
      expect(chain.rows.map((r) => r.event_type)).toContain('PATPS_OWNERSHIP_STATE_CHANGED');
    });

    it('is private to the owner and needs a sign-in', async () => {
      const owner = await createUser(); const other = await createUser(); const d = await createDevice(owner.id);
      expect((await as(other, 'get', `/patps/devices/${d}`)).status).toBe(404);
      expect((await as(other, 'post', `/patps/devices/${d}/evidence-snapshot`)).status).toBe(404);
      expect((await as(other, 'post', `/patps/devices/${d}/revoke-agent`).send({confirm: true})).status).toBe(404);
      expect((await request(app).get(`/api/v1/patps/devices/${d}`)).status).toBe(401);
      expect((await db.query('SELECT 1 FROM patps_device_ownership WHERE device_id=$1', [d])).rowCount).toBe(0);
    });

    it('isReported tells other flows (such as ownership transfer) whether the device is reported', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await overview(u, d);
      expect(await patps.isReported(db, d)).toBe(false);
      await addCase(u.id, d, 'OPEN', 'MISSING'); await overview(u, d);
      expect(await patps.isReported(db, d)).toBe(true);
    });
  });

  describe('capability evidence', () => {
    it('a claim is reported, never verified, without the R7 trust record', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await patps.reportCapabilities(db, {deviceId: d, input: {platform: 'android', agentVersion: '1.0', managementMode: 'ANDROID_DEVICE_OWNER', claims: {remoteLock: true, resetProtection: true, backup: false, hardwareKey: true}}});
      const cap = (await overview(u, d)).capabilities;
      expect(cap.attestation).toBe('not_enrolled');
      expect(cap.capabilities.remoteLock).toMatchObject({status: 'reported', verified: false});
      expect(cap.capabilities.hardwareKey).toMatchObject({status: 'reported', verified: false}); // the device saying so is not proof
      expect(cap.capabilities.resetProtection).toMatchObject({status: 'reported', verified: false}); // not even a managed device's claim is verified here
      expect(cap.capabilities.backup.status).toBe('unsupported');
      expect(cap.capabilities.tamperDetection.status).toBe('unknown');
    });

    it('lock, locate and the hardware key become verified only for an enrolled, fresh R7 device; reset protection never does', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
      await patps.reportCapabilities(db, {deviceId: d, input: {platform: 'ANDROID', claims: {remoteLock: true, remoteLocate: true, resetProtection: true}}});
      const cap = (await overview(u, d)).capabilities;
      expect(cap.attestation).toBe('verified');
      expect(cap.capabilities.remoteLock).toMatchObject({status: 'verified', verified: true});
      expect(cap.capabilities.hardwareKey.status).toBe('verified');
      expect(cap.capabilities.resetProtection).toMatchObject({status: 'reported', verified: false});
      await db.query(`UPDATE r7.device_trust SET last_verified_at = now() - interval '3 days', attested_at = now() - interval '3 days' WHERE device_id=$1`, [d]);
      expect((await overview(u, d)).capabilities.capabilities.remoteLock.status).toBe('reported'); // stale trust no longer verifies anything
    });

    it('the agent report is strict: unknown platform, mode, field or a non-boolean is refused and nothing is stored', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const bad = [{platform: 'PALMOS'}, {platform: 'ANDROID', managementMode: 'GOD_MODE'}, {platform: 'ANDROID', claims: {rootAccess: true}}, {platform: 'ANDROID', claims: {remoteLock: 'yes'}}, {platform: 'ANDROID', claims: []}, null, []];
      for (const input of bad) await expect(patps.reportCapabilities(db, {deviceId: d, input})).rejects.toMatchObject({status: 400});
      await expect(patps.reportCapabilities(db, {deviceId: crypto.randomUUID(), input: {platform: 'ANDROID'}})).rejects.toMatchObject({status: 404});
      expect((await db.query('SELECT 1 FROM patps_device_capabilities WHERE device_id=$1', [d])).rowCount).toBe(0);
    });
  });

  describe('evidence snapshot', () => {
    it('seals a manifest with its sha256, lists it, and writes the R7 audit chain', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
      await db.query(`INSERT INTO device_locations (id,"userId","deviceId",lat,lng,"recordedAt") VALUES ($1,$2,$3,38.3,-76.5,now())`, [crypto.randomUUID(), u.id, d]);
      await db.query(`INSERT INTO device_audit_logs (id,"userId","deviceId",action,severity) VALUES ($1,$2,$3,'DEVICE_LOCK_QUEUED','WARNING')`, [crypto.randomUUID(), u.id, d]);
      await addCase(u.id, d, 'OPEN', 'STOLEN');
      const res = await as(u, 'post', `/patps/devices/${d}/evidence-snapshot`);
      expect(res.status).toBe(201);
      expect(res.body.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(res.body.counts).toMatchObject({locations: 1, securityEvents: 1});
      const row = (await db.query('SELECT manifest, manifest_sha256, recovery_case_id FROM patps_evidence_snapshots WHERE id=$1', [res.body.id])).rows[0];
      expect(row.manifest_sha256).toBe(res.body.sha256);
      expect(patps.canonical(JSON.parse(JSON.stringify(row.manifest)))).toBeTruthy();
      expect(row.recovery_case_id).toBeTruthy();
      const chain = await db.query(`SELECT event_type, details FROM r7.audit_chain WHERE object_id=$1 AND event_type='PATPS_EVIDENCE_PRESERVED'`, [d]);
      expect([chain.rowCount, chain.rows[0].details.sha256]).toEqual([1, res.body.sha256]);
      expect((await overview(u, d)).evidenceSnapshots.map((s) => s.id)).toContain(res.body.id);
    });

    it('is append-only: a sealed snapshot cannot be changed or deleted', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await as(u, 'post', `/patps/devices/${d}/evidence-snapshot`);
      await expect(db.query(`UPDATE patps_evidence_snapshots SET manifest_sha256=$2 WHERE id=$1`, [res.body.id, 'b'.repeat(64)])).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM patps_evidence_snapshots WHERE id=$1`, [res.body.id])).rejects.toThrow(/append-only/);
    });

    it('needs recent MFA', async () => {
      const u = await createUser({mfa: false}); const d = await createDevice(u.id);
      const res = await as(u, 'post', `/patps/devices/${d}/evidence-snapshot`);
      expect([res.status, res.body.code]).toEqual([403, 'MFA_STEP_UP_REQUIRED']);
      expect((await db.query('SELECT 1 FROM patps_evidence_snapshots WHERE device_id=$1', [d])).rowCount).toBe(0);
    });
  });

  describe('revoke device access', () => {
    it('revokes the key and the trust, cancels waiting commands, audits it, and the device is then refused commands', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
      const queued = await as(u, 'post', `/devices/${d}/commands`).set('Idempotency-Key', `k-${crypto.randomUUID()}`).send({commandType: 'LOCATE_DEVICE'});
      expect(queued.status).toBe(202);
      const res = await as(u, 'post', `/patps/devices/${d}/revoke-agent`).send({confirm: true});
      expect([res.status, res.body.keysRevoked, res.body.trustRevoked, res.body.commandsCancelled]).toEqual([200, 1, 1, 1]);
      expect((await db.query(`SELECT status FROM r6_device_keys WHERE device_id=$1`, [d])).rows[0].status).toBe('revoked');
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d])).rows[0].state).toBe('revoked');
      expect((await db.query(`SELECT state FROM r7.commands WHERE device_id=$1`, [d])).rows[0].state).toBe('cancelled');
      expect((await db.query(`SELECT 1 FROM device_audit_logs WHERE "deviceId"=$1 AND action='DEVICE_ACCESS_REVOKED'`, [d])).rowCount).toBe(1);
      expect((await db.query(`SELECT 1 FROM r7.audit_chain WHERE object_id=$1 AND event_type='PATPS_DEVICE_ACCESS_REVOKED'`, [d])).rowCount).toBe(1);
      const after = await as(u, 'post', `/devices/${d}/commands`).set('Idempotency-Key', `k-${crypto.randomUUID()}`).send({commandType: 'LOCATE_DEVICE'});
      expect(after.status).toBeGreaterThanOrEqual(400); // a revoked device gets no more commands
      expect((await db.query(`SELECT 1 FROM devices WHERE id=$1`, [d])).rowCount).toBe(1); // still registered
    });

    it('needs an explicit confirmation and recent MFA, and does nothing without them', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
      const noConfirm = await as(u, 'post', `/patps/devices/${d}/revoke-agent`).send({});
      expect([noConfirm.status, noConfirm.body.code]).toEqual([400, 'CONFIRMATION_REQUIRED']);
      const weak = await createUser({mfa: false}); const d2 = await createDevice(weak.id, {enrolled: true});
      expect((await as(weak, 'post', `/patps/devices/${d2}/revoke-agent`).send({confirm: true})).status).toBe(403);
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d])).rows[0].state).toBe('verified');
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d2])).rows[0].state).toBe('verified');
    });

    it('cannot be done from the device being revoked (same-device rule)', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: true});
      const res = await as(u, 'post', `/patps/devices/${d}/revoke-agent`).set('x-current-device-id', d).send({confirm: true});
      expect([res.status, res.body.code]).toEqual([403, 'SAME_DEVICE_RESTRICTED']);
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d])).rows[0].state).toBe('verified'); // nothing was revoked
      expect((await as(u, 'post', `/patps/devices/${d}/revoke-agent`).set('x-current-device-id', crypto.randomUUID()).send({confirm: true})).status).toBe(200); // from another device it works
    });

    it('revoking a device that was never enrolled is harmless and reports zeros', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await as(u, 'post', `/patps/devices/${d}/revoke-agent`).send({confirm: true});
      expect([res.status, res.body.keysRevoked, res.body.trustRevoked, res.body.commandsCancelled]).toEqual([200, 0, 0, 0]);
    });
  });
});

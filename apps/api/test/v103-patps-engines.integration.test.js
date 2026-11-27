/**
 * v10.3: the PATPS engines on top of R6/R7. SIL authorizes and audits (R6/R7 stays authoritative, nothing is signed without a configured key, destructive actions stay off),
 * REP detects (signed endpoint events, replay protection, one incident per type, "stale" never reads as protected), DFE protects stored data (AES-256-GCM, wrapped keys only,
 * immutable objects, step-up to decrypt, key rotation through SIL). Needs RUN_DB_TESTS=1; scratch database only. The device-side HTTP route is not exercised (signed agent requests).
 */
const crypto = require('crypto');
const {execSync} = require('child_process');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const b64 = (n) => crypto.randomBytes(n).toString('base64');

describeDb('v10.3 PATPS engines (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let engines; let shared; let sil; let silPorts; let repPorts; let dfePorts; let rep; let routes;
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  const uuid = () => crypto.randomUUID();

  async function createUser({mfa = true} = {}) {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Engine User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, uuid(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, token: signAccessToken({sub: id, email, sid}), req: {auth: {userId: id, sessionId: sid}, header: () => undefined}};
  }
  async function createDevice(userId, {enrolled = true, os = 'Android', trustAgeHours = 0} = {}) {
    const id = uuid(); const keys = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,'Galaxy A03s','verified',NOW())`, [id, userId, `Dev ${id.slice(0, 5)}`, os]);
    if (enrolled) {
      const when = new Date(Date.now() - trustAgeHours * 3600 * 1000);
      await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,$4,$4,10)`, [id, userId, uuid(), when]);
      await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5)`, [userId, id, keys.publicKey.export({type: 'spki', format: 'pem'}), uuid(), 'a'.repeat(64)]);
    }
    return {id, keys, sign: (text) => crypto.sign('sha256', Buffer.from(text), {key: keys.privateKey, dsaEncoding: 'der'}).toString('base64url')};
  }
  const event = (over = {}) => ({eventId: `evt-${uuid()}`, occurredAt: new Date().toISOString(), sequence: 1, type: 'RANSOMWARE_BEHAVIOR', severity: 'CRITICAL', summary: 'test', evidence: {}, ...over});
  const ingest = (d, ev, {raw = JSON.stringify(ev), sig, verifiedDeviceId = d.id} = {}) => shared.inTransaction(db, async (client) => {
    const svc = new rep.service.RealTimeProtectionService(repPorts.createRepPorts({client, verifiedDeviceId}));
    return svc.ingest({credential: 'r6-signed', deviceId: d.id, event: ev, rawBody: raw, signature: sig === undefined ? d.sign(raw) : sig});
  });
  const posture = (d, over = {}) => { const p = {state: 'ENABLED', mechanism: 'BitLocker', volumeId: 'C:', collectedAt: new Date().toISOString(), evidenceDigest: 'e'.repeat(64), source: 'SIGNED_AGENT', ...over}; return shared.inTransaction(db, async (client) => { const svc = new rep.service.RealTimeProtectionService(repPorts.createRepPorts({client, verifiedDeviceId: d.id})); const raw = JSON.stringify(p); return svc.reportDiskPosture({credential: 'r6-signed', deviceId: d.id, posture: p, rawBody: raw, signature: d.sign(raw)}); }); };
  const n = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int c FROM ${table} WHERE ${where}`, params)).rows[0].c;

  beforeAll(async () => {
    execSync('npx tsc -p engines', {cwd: path.resolve(__dirname, '..'), stdio: 'ignore'}); // the compiled engines are what the API loads
    scratch = await createScratchDatabase('isavecloud_v103_patps_engines_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v103-patps-engines', DFE_MASTER_KEY_B64: b64(32)});
    ({pool: db} = require('../src/db'));
    ({signAccessToken} = require('../src/middleware/auth'));
    shared = require('../src/patps-engines/shared'); silPorts = require('../src/patps-engines/sil-ports'); repPorts = require('../src/patps-engines/rep-ports'); dfePorts = require('../src/patps-engines/dfe-ports');
    engines = require('../src/patps-engines/load'); rep = engines.rep(); sil = engines.sil(); routes = require('../src/patps-engines/routes');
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
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  // ------------------------------------------------------------------------------------------------------------------------------------ SIL
  describe('SIL: authorize and protect', () => {
    const serviceFor = (u, signer, env = {}) => new sil.service.SecurityIsolationService(silPorts.createSilPorts({pool: db, req: u.req, signer, env}), 'kid-1', 'isavecloud-device-agent', '1');
    const fakeSigner = async () => Buffer.from('sig').toString('base64');
    const lock = (u, d, over = {}) => ({sessionId: u.sid, tenantId: u.id, deviceId: d.id, action: 'DEVICE_LOCK', reason: 'Owner asked', requestId: `req-${uuid()}`, ...over});

    it('with no signing key configured nothing is signed or queued (fail closed), and the route says why', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const res = await as(u, 'post', '/sil/commands').send({deviceId: d.id, action: 'DEVICE_LOCK', reason: 'test', requestId: 'r1'});
      expect([res.status, res.body.code]).toEqual([503, 'KMS_NOT_CONFIGURED']);
      expect(await n('sil_signed_commands', 'device_id=$1', [d.id])).toBe(0);
    });

    it('a signed-out caller is 401, a malformed or unknown action is 400', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await request(app).post('/api/v1/sil/commands').send({})).status).toBe(401);
      expect((await as(u, 'post', '/sil/commands').send({deviceId: d.id, action: 'FORMAT_EVERYTHING', reason: 'x', requestId: 'r'})).status).toBe(400);
      expect((await as(u, 'post', '/sil/commands').send({deviceId: 5})).status).toBe(400);
    });

    it('with a signer: an enrolled device is authorized, signed, audited (SIL chain + R7 chain), nonce-reserved and queued; the chain verifies', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const out = await serviceFor(u, fakeSigner).requestCommand(lock(u, d));
      expect(out.status).toBe('QUEUED');
      const row = (await db.query('SELECT * FROM sil_signed_commands WHERE command_id=$1', [out.commandId])).rows[0];
      expect([row.state, row.action, row.tenant_id]).toEqual(['QUEUED', 'DEVICE_LOCK', u.id]);
      expect(row.payload.expiresAt - row.payload.issuedAt).toBeLessThanOrEqual(90000);
      expect(await n('sil_command_nonces', 'device_id=$1', [d.id])).toBe(0); // nonces are reserved when a DEVICE verifies a command, not when it is issued
      expect(await n('sil_audit_events', 'tenant_id=$1', [u.id])).toBe(1);
      expect(await n('r7.audit_chain', `object_id=$1 AND event_type='PATPS_DEVICE_LOCK'`, [d.id])).toBe(1);
      expect(await shared.verifySilChain(db, u.id)).toMatchObject({ok: true, count: 1});
    });

    it('R6/R7 stays authoritative for every action: an un-enrolled device is refused and nothing is signed or queued', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {enrolled: false});
      await expect(serviceFor(u, fakeSigner).requestCommand(lock(u, d))).rejects.toMatchObject({code: 'R6_R7_AUTHORIZATION_REQUIRED'});
      const stale = await createDevice(u.id, {trustAgeHours: 72});
      await expect(serviceFor(u, fakeSigner).requestCommand(lock(u, stale))).rejects.toMatchObject({code: 'R6_R7_AUTHORIZATION_REQUIRED'});
      expect(await n('sil_signed_commands', 'tenant_id=$1', [u.id])).toBe(0);
    });

    it('needs a fresh step-up, and another account cannot reach the device', async () => {
      const weak = await createUser({mfa: false}); const dw = await createDevice(weak.id);
      await expect(serviceFor(weak, fakeSigner).requestCommand(lock(weak, dw))).rejects.toThrow('FRESH_STEP_UP_REQUIRED');
      const owner = await createUser(); const intruder = await createUser(); const d = await createDevice(owner.id);
      await expect(serviceFor(intruder, fakeSigner).requestCommand(lock(intruder, d))).rejects.toMatchObject({status: 404});
    });

    it('destructive actions stay off: Remote Wipe is disabled by default, and Prevent Wipe needs a managed device', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await expect(serviceFor(u, fakeSigner).requestCommand(lock(u, d, {action: 'REMOTE_WIPE'}))).rejects.toThrow('REMOTE_WIPE_DISABLED');
      await expect(serviceFor(u, fakeSigner, {PATPS_REMOTE_WIPE_ENABLED: 'true'}).requestCommand(lock(u, d, {action: 'REMOTE_WIPE'}))).rejects.toThrow('MANAGED_ENROLLMENT_REQUIRED');
      await expect(serviceFor(u, fakeSigner).requestCommand(lock(u, d, {action: 'PREVENT_WIPE'}))).rejects.toThrow('MANAGED_ENROLLMENT_REQUIRED');
      expect(await n('sil_signed_commands', 'tenant_id=$1', [u.id])).toBe(0);
    });

    it('the SIL audit is append-only', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await serviceFor(u, fakeSigner).requestCommand(lock(u, d));
      await expect(db.query(`UPDATE sil_audit_events SET outcome='X' WHERE tenant_id=$1`, [u.id])).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM sil_audit_events WHERE tenant_id=$1`, [u.id])).rejects.toThrow(/append-only/);
    });

    it('a device receipt is accepted only with a valid hardware-key signature over the exact command binding', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const svc = serviceFor(u, fakeSigner);
      const out = await svc.requestCommand(lock(u, d));
      const row = (await db.query('SELECT payload FROM sil_signed_commands WHERE command_id=$1', [out.commandId])).rows[0];
      const payloadHash = crypto.createHash('sha256').update(sil.canonical.canonicalCommand(row.payload), 'utf8').digest('hex');
      const executedAt = new Date().toISOString();
      const fields = {commandId: out.commandId, deviceId: d.id, payloadHash, outcome: 'EXECUTED', executedAt};
      const device = await shared.loadTrustedDevice(db, u.id, d.id);
      const good = {commandId: out.commandId, payloadHash, outcome: 'EXECUTED', executedAt, signature: d.sign(JSON.stringify(fields))};
      await expect(svc.acceptReceipt({tenantId: u.id, deviceId: d.id, receipt: good, deviceSessionId: 's'})).resolves.toBeUndefined();
      await expect(svc.acceptReceipt({tenantId: u.id, deviceId: d.id, receipt: {...good, outcome: 'REFUSED'}, deviceSessionId: 's'})).rejects.toThrow('INVALID_DEVICE_RECEIPT');
      await expect(svc.acceptReceipt({tenantId: u.id, deviceId: d.id, receipt: {...good, payloadHash: 'f'.repeat(64)}, deviceSessionId: 's'})).rejects.toThrow('INVALID_DEVICE_RECEIPT');
      expect(device.revoked).toBe(false);
    });

    it('the KMS signer refuses without a key id, and signs through KMS when one is configured', async () => {
      await expect(silPorts.createSilSigner({})('k', '{}')).rejects.toMatchObject({code: 'KMS_NOT_CONFIGURED'});
      const calls = [];
      const fake = {send: async (c) => { calls.push(c); return {Signature: Buffer.from('kms-signature')}; }};
      const sig = await silPorts.createSilSigner({SIL_KMS_KEY_ID: 'arn:key/1'}, fake)('k', '{"a":1}');
      expect([calls[0].name, calls[0].input.SigningAlgorithm, calls[0].input.MessageType, Buffer.from(sig, 'base64').toString()]).toEqual(['SignCommand', 'ECDSA_SHA_256', 'RAW', 'kms-signature']);
    });
  });

  // ------------------------------------------------------------------------------------------------------------------------------------ REP
  describe('REP: detect', () => {
    it('a signed ransomware event is stored, raises one critical incident, reserves its id and is audited', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const ev = event();
      expect(await ingest(d, ev)).toEqual({accepted: true, incidentCreated: true});
      expect(await n('endpoint_security_events', 'device_id=$1', [d.id])).toBe(1);
      const inc = (await db.query('SELECT incident_type, severity, status FROM endpoint_security_incidents WHERE device_id=$1', [d.id])).rows;
      expect(inc).toEqual([{incident_type: 'POSSIBLE_RANSOMWARE', severity: 'CRITICAL', status: 'OPEN'}]);
      expect(await n('endpoint_event_reservations', 'device_id=$1', [d.id])).toBe(1);
      expect(await n('sil_audit_events', `tenant_id=$1 AND action='ENDPOINT_EVENT_INGESTED'`, [u.id])).toBe(1);
    });

    it('a replayed event id is refused and adds nothing', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const ev = event();
      await ingest(d, ev);
      await expect(ingest(d, ev)).rejects.toThrow('EVENT_REPLAY_DETECTED');
      expect(await n('endpoint_security_events', 'device_id=$1', [d.id])).toBe(1);
    });

    it('a bad signature, a body that is not what was signed, a stale event and an unauthenticated agent are all refused; a failed ingest releases the event id', async () => {
      const u = await createUser(); const d = await createDevice(u.id); const ev = event();
      await expect(ingest(d, ev, {sig: d.sign('something else')})).rejects.toThrow('INVALID_EVENT_SIGNATURE');
      const other = event({summary: 'different'});
      await expect(ingest(d, other, {raw: JSON.stringify(ev), sig: d.sign(JSON.stringify(ev))})).rejects.toMatchObject({code: 'EVENT_BODY_MISMATCH'});
      await expect(ingest(d, event({occurredAt: new Date(Date.now() - 3600 * 1000).toISOString()}))).rejects.toThrow('EVENT_TIMESTAMP_INVALID');
      await expect(ingest(d, event(), {verifiedDeviceId: uuid()})).rejects.toMatchObject({code: 'AGENT_NOT_AUTHENTICATED'});
      expect(await n('endpoint_security_events', 'device_id=$1', [d.id])).toBe(0);
      expect(await n('endpoint_event_reservations', 'device_id=$1', [d.id])).toBe(0); // the same event can be retried once it is correct
      expect(await ingest(d, ev)).toMatchObject({accepted: true});
    });

    it('a device whose attestation is stale, or that is not a supported endpoint, is not trusted', async () => {
      const u = await createUser(); const stale = await createDevice(u.id, {trustAgeHours: 3});
      await expect(ingest(stale, event())).rejects.toThrow('DEVICE_NOT_TRUSTED_OR_ATTESTATION_STALE');
      await db.query(`UPDATE r7.device_trust SET last_verified_at = now(), attested_at = now() WHERE device_id=$1`, [stale.id]);
      await db.query(`UPDATE r7.device_trust SET state='revoked' WHERE device_id=$1`, [stale.id]);
      await expect(ingest(stale, event())).rejects.toThrow('DEVICE_NOT_TRUSTED_OR_ATTESTATION_STALE');
      const unknown = await createDevice(u.id, {os: 'Plan9'});
      await db.query(`UPDATE devices SET type='GADGET', model='Thing' WHERE id=$1`, [unknown.id]);
      await expect(ingest(unknown, event())).rejects.toMatchObject({code: 'DEVICE_PLATFORM_UNSUPPORTED'});
    });

    it('repeat events of one kind update the open incident (no pile-up) and raise its severity; a heartbeat creates no incident', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await ingest(d, event({type: 'FILE_BURST_MODIFICATION', severity: 'HIGH'}));
      await ingest(d, event({type: 'FILE_BURST_MODIFICATION', severity: 'CRITICAL'}));
      expect(await n('endpoint_security_incidents', `device_id=$1 AND incident_type='SUSPICIOUS_FILE_ACTIVITY'`, [d.id])).toBe(1);
      expect(await ingest(d, event({type: 'HEARTBEAT', severity: 'INFO'}))).toEqual({accepted: true, incidentCreated: false});
      expect(await n('endpoint_security_incidents', 'device_id=$1', [d.id])).toBe(1);
    });

    it('events are append-only evidence', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await ingest(d, event());
      await expect(db.query('DELETE FROM endpoint_security_events WHERE device_id=$1', [d.id])).rejects.toThrow(/append-only/);
    });

    it('owner status: no agent, active heartbeat, and stale heartbeat (a healthy past report is never "protected")', async () => {
      const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
      expect((await as(u, 'get', `/rep/devices/${d.id}/status`)).body.monitoring).toBe('no_agent');
      await ingest(d, event({type: 'HEARTBEAT', severity: 'INFO'}));
      expect((await as(u, 'get', `/rep/devices/${d.id}/status`)).body.monitoring).toBe('active');
      await db.query(`UPDATE r7.device_trust SET last_verified_at = now() - interval '3 hours', attested_at = now() - interval '3 hours' WHERE device_id=$1`, [d.id]);
      expect((await as(u, 'get', `/rep/devices/${d.id}/status`)).body.monitoring).toBe('stale'); // attestation went stale
      expect((await as(other, 'get', `/rep/devices/${d.id}/status`)).status).toBe(404);
      expect((await request(app).get(`/api/v1/rep/devices/${d.id}/status`)).status).toBe(401);
    });

    it('the owner can triage or resolve an incident but not "contain" it (containment is disabled); other accounts cannot touch it', async () => {
      const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
      await ingest(d, event());
      const id = (await db.query('SELECT id FROM endpoint_security_incidents WHERE device_id=$1', [d.id])).rows[0].id;
      expect((await as(u, 'post', `/rep/incidents/${id}/status`).send({status: 'CONTAINED'})).status).toBe(400);
      expect((await as(other, 'post', `/rep/incidents/${id}/status`).send({status: 'RESOLVED'})).status).toBe(404);
      expect((await as(u, 'post', `/rep/incidents/${id}/status`).send({status: 'TRIAGED'})).body.status).toBe('TRIAGED');
    });
  });

  // ------------------------------------------------------------------------------------------------------------------------------------ DFE
  describe('DFE: protect stored data', () => {
    const plain = (text = 'private iSaveCloud content') => ({base64Content: Buffer.from(text).toString('base64')});

    it('encrypts a file: only ciphertext and a wrapped key are stored; decrypting needs a fresh MFA step-up and returns the original', async () => {
      const u = await createUser(); const weak = await createUser({mfa: false}); const id = uuid();
      const res = await as(u, 'post', `/dfe/files/${id}/encrypt`).send(plain());
      expect([res.status, res.body.algorithm, res.body.wrappedKeyStored]).toEqual([201, 'AES-256-GCM', true]);
      expect(res.body).not.toHaveProperty('ciphertext');
      const row = (await db.query('SELECT * FROM dfe_encrypted_objects WHERE object_id=$1', [id])).rows[0];
      expect(row.ciphertext.toString()).not.toContain('private iSaveCloud');
      expect(row.wrapped_key).toBeTruthy();
      expect(row.kid).toMatch(/^local-/);
      const got = await as(u, 'post', `/dfe/files/${id}/decrypt`).send({});
      expect(Buffer.from(got.body.base64Content, 'base64').toString()).toBe('private iSaveCloud content');
      const wid = uuid(); await as(weak, 'post', `/dfe/files/${wid}/encrypt`).send(plain());
      const denied = await as(weak, 'post', `/dfe/files/${wid}/decrypt`).send({});
      expect([denied.status, denied.body.code]).toEqual([403, 'MFA_STEP_UP_REQUIRED']);
      expect(await n('sil_audit_events', `tenant_id=$1 AND action IN ('FILE_ENCRYPTED','FILE_DECRYPTED')`, [u.id])).toBe(2);
    });

    it('objects are immutable and private: a second encrypt of the same id is 409, another account gets 404 and cannot claim the id', async () => {
      const u = await createUser(); const other = await createUser(); const id = uuid();
      await as(u, 'post', `/dfe/files/${id}/encrypt`).send(plain());
      expect((await as(u, 'post', `/dfe/files/${id}/encrypt`).send(plain('overwrite'))).body.code).toBe('OBJECT_EXISTS');
      expect((await as(other, 'get', `/dfe/files/${id}`)).status).toBe(404);
      expect((await as(other, 'post', `/dfe/files/${id}/decrypt`).send({})).status).toBe(404);
      const claim = await as(other, 'post', `/dfe/files/${id}/encrypt`).send(plain('mine'));
      expect([claim.status, claim.body.code]).toEqual([403, 'NOT_THE_OWNER']);
      expect((await request(app).post(`/api/v1/dfe/files/${id}/decrypt`).send({})).status).toBe(401);
    });

    it('tampered ciphertext is detected: decrypt fails, and the recovery check reports it', async () => {
      const u = await createUser(); const id = uuid();
      await as(u, 'post', `/dfe/files/${id}/encrypt`).send(plain());
      expect((await as(u, 'post', `/dfe/files/${id}/verify`).send({})).body.recoverable).toBe(true);
      await db.query(`UPDATE dfe_encrypted_objects SET ciphertext = set_byte(ciphertext, 0, get_byte(ciphertext, 0) # 1) WHERE object_id=$1`, [id]);
      const bad = await as(u, 'post', `/dfe/files/${id}/decrypt`).send({});
      expect([bad.status, bad.body.code]).toEqual([409, 'CIPHERTEXT_AUTHENTICATION_FAILED']);
      expect(await as(u, 'post', `/dfe/files/${id}/verify`).send({}).then((r) => [r.body.recoverable, r.body.reason])).toEqual([false, 'CIPHERTEXT_AUTHENTICATION_FAILED']);
    });

    it('with no key management configured nothing is encrypted (fail closed), and a local key is refused in production', async () => {
      const u = await createUser(); const saved = process.env.DFE_MASTER_KEY_B64;
      delete process.env.DFE_MASTER_KEY_B64;
      try {
        const res = await as(u, 'post', `/dfe/files/${uuid()}/encrypt`).send(plain());
        expect([res.status, res.body.code]).toEqual([503, 'KEY_WRAPPER_NOT_CONFIGURED']);
        expect(await n('dfe_encrypted_objects', 'tenant_id=$1', [u.id])).toBe(0);
      } finally { process.env.DFE_MASTER_KEY_B64 = saved; }
      await expect(dfePorts.createKeyWrapper({DFE_MASTER_KEY_B64: b64(32), NODE_ENV: 'production'}).wrapDataKey('t', 'o', Buffer.alloc(32))).rejects.toMatchObject({code: 'KEY_WRAPPER_NOT_CONFIGURED'});
    });

    it('rejects bad ids, empty content and oversize objects', async () => {
      const u = await createUser();
      expect((await as(u, 'post', '/dfe/files/not-a-uuid/encrypt').send(plain())).body.code).toBe('INVALID_OBJECT_ID');
      expect((await as(u, 'post', `/dfe/files/${uuid()}/encrypt`).send({base64Content: ''})).status).toBe(400);
      expect((await as(u, 'post', `/dfe/files/${uuid()}/encrypt`).send({base64Content: Buffer.alloc(8 * 1024 * 1024 + 1024).toString('base64')})).status).toBe(413);
    });

    it('key rotation is a SIL decision with MFA step-up: it re-wraps every key under the current key, the data still decrypts without the old key, and it is audited', async () => {
      const u = await createUser(); const weak = await createUser({mfa: false}); const id = uuid();
      const oldKey = process.env.DFE_MASTER_KEY_B64;
      await as(u, 'post', `/dfe/files/${id}/encrypt`).send(plain('rotate me'));
      const oldKid = (await db.query('SELECT kid FROM dfe_encrypted_objects WHERE object_id=$1', [id])).rows[0].kid;
      process.env.DFE_MASTER_KEY_B64 = b64(32); process.env.DFE_MASTER_KEY_PREVIOUS_B64 = oldKey;
      try {
        expect((await as(u, 'get', '/dfe/status')).body.needsRewrap).toBe(1);
        const denied = await as(weak, 'post', '/dfe/keys/rotate').send({requestId: 'r', reason: 'scheduled'});
        expect([denied.status, denied.body.code]).toEqual([403, 'FRESH_STEP_UP_REQUIRED']);
        expect((await as(u, 'post', '/dfe/keys/rotate').send({reason: ''})).status).toBe(403); // SIL needs a request id and a reason
        const done = await as(u, 'post', '/dfe/keys/rotate').send({requestId: `rot-${uuid()}`, reason: 'scheduled rotation'});
        expect([done.status, done.body.rewrapped]).toEqual([200, 1]);
        delete process.env.DFE_MASTER_KEY_PREVIOUS_B64; // the old key is gone
        const newKid = (await db.query('SELECT kid FROM dfe_encrypted_objects WHERE object_id=$1', [id])).rows[0].kid;
        expect(newKid).not.toBe(oldKid);
        const got = await as(u, 'post', `/dfe/files/${id}/decrypt`).send({});
        expect(Buffer.from(got.body.base64Content, 'base64').toString()).toBe('rotate me');
        expect((await as(u, 'get', '/dfe/status')).body.needsRewrap).toBe(0);
        expect(await n('sil_audit_events', `tenant_id=$1 AND action='KEY_ROTATION'`, [u.id])).toBeGreaterThanOrEqual(2);
      } finally { process.env.DFE_MASTER_KEY_B64 = oldKey; delete process.env.DFE_MASTER_KEY_PREVIOUS_B64; }
    });

    it('the AWS KMS wrapper binds the data key to the tenant and object (encryption context)', async () => {
      const store = new Map();
      const fake = {send: async (c) => {
        const ctx = JSON.stringify(c.input.EncryptionContext);
        if (c.name === 'EncryptCommand') { const blob = Buffer.from(`${ctx}|${Buffer.from(c.input.Plaintext).toString('base64')}`); store.set(blob.toString('base64'), 1); return {CiphertextBlob: blob}; }
        const [boundCtx, key] = Buffer.from(c.input.CiphertextBlob).toString().split('|');
        if (boundCtx !== ctx) throw new Error('InvalidCiphertextException');
        return {Plaintext: Buffer.from(key, 'base64')};
      }};
      const w = dfePorts.createKeyWrapper({DFE_KMS_KEY_ID: 'arn:key/9'}, fake);
      const dek = crypto.randomBytes(32);
      const wrapped = await w.wrapDataKey('t1', 'o1', dek);
      expect(wrapped.kid).toBe('arn:key/9');
      expect((await w.unwrapDataKey('t1', 'o1', wrapped.kid, wrapped.wrappedKey)).equals(dek)).toBe(true);
      await expect(w.unwrapDataKey('t2', 'o1', wrapped.kid, wrapped.wrappedKey)).rejects.toThrow('InvalidCiphertextException');
    });

    it('disk-encryption posture: no evidence, stale evidence, disabled and enabled are told apart; the source is what the server verified', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {os: 'Windows'});
      const status = async () => (await as(u, 'get', `/dfe/devices/${d.id}/encryption-status`)).body;
      expect((await status()).policy).toEqual({compliant: false, reason: 'NO_ENCRYPTION_EVIDENCE'});
      await posture(d, {source: 'MDM'});
      const ok = await status();
      expect([ok.policy.compliant, ok.posture.source]).toEqual([true, 'SIGNED_AGENT']); // a device cannot claim "MDM"
      await posture(d, {state: 'DISABLED'});
      expect((await status()).policy.reason).toBe('DISK_ENCRYPTION_DISABLED');
      await db.query(`UPDATE endpoint_disk_posture SET state='ENABLED', collected_at = now() - interval '3 days' WHERE device_id=$1`, [d.id]);
      expect((await status()).policy.reason).toBe('STALE_ENCRYPTION_EVIDENCE');
      const other = await createUser();
      expect((await as(other, 'get', `/dfe/devices/${d.id}/encryption-status`)).status).toBe(404);
    });

    it('posture must be exactly what the device signed, and a stale posture is refused', async () => {
      const u = await createUser(); const d = await createDevice(u.id, {os: 'Windows'});
      const p = {state: 'ENABLED', mechanism: 'BitLocker', volumeId: 'C:', collectedAt: new Date().toISOString(), evidenceDigest: 'e'.repeat(64), source: 'SIGNED_AGENT'};
      await expect(shared.inTransaction(db, async (client) => new rep.service.RealTimeProtectionService(repPorts.createRepPorts({client, verifiedDeviceId: d.id}))
        .reportDiskPosture({credential: 'r', deviceId: d.id, posture: {...p, state: 'DISABLED'}, rawBody: JSON.stringify(p), signature: d.sign(JSON.stringify(p))}))).rejects.toMatchObject({code: 'EVENT_BODY_MISMATCH'});
      await expect(posture(d, {collectedAt: new Date(Date.now() - 3600 * 1000).toISOString()})).rejects.toThrow('DISK_POSTURE_STALE');
    });
  });

  it('the device-side handlers exist and fail cleanly without a verified device (the signed HTTP path is not exercised here)', async () => {
    const res = {headers: {}, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }};
    await routes.repIngest()({verifiedDevice: {deviceId: uuid()}, body: {}, header: () => ''}, res);
    expect([401, 404, 400, 503]).toContain(res.code);
  });
});

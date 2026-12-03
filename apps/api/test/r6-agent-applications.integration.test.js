/**
 * R6: separately registered Android agent identities, end to end over HTTP on a throwaway PostgreSQL database (opt in with RUN_DB_TESTS=1).
 * Attestation evidence is synthetic (helpers/r6-fixtures.js) but goes through the real verifier, real enrollment, real signature check and real R7 queue.
 * The agent never sends an account token: its requests are authenticated by the registered hardware key alone.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const fx = require('./helpers/r6-fixtures');
const {canonical} = require('../src/r6/crypto.cjs');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const MOBILE = 'com.isavecloud.mobile';
const AGENT = 'com.isavecloud.agent';
const AGENT_DIGEST = 'cd'.repeat(32);
const MOBILE_DIGEST = 'ab'.repeat(32);

describeDb('R6 separately registered agent identities (real PostgreSQL)', () => {
  let scratch, app, db, signAccessToken, registry;

  async function createUser({stepUp = true} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file) VALUES ($1,$2,'T',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at) VALUES($1,$2,$3,$4,$5,$6)`, [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});
  const anon = (method, path) => request(app)[method](path);

  const authorize = (u, deviceId, packageName = AGENT) => as(u, 'post', '/api/v1/device-agent/enrollment/authorize').send({deviceId, packageName});

  /** The agent app's side: no account token, only the authorization code. */
  async function agentEnroll(authorization, deviceId, {pkg = AGENT, digestHex = AGENT_DIGEST, key = fx.ec(), challenge, chain} = {}) {
    const built = fx.androidChain({challenge: challenge || authorization, pkg, digestHex, leafKey: key, ...chain});
    process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
    const res = await anon('post', '/api/v1/device-agent/enrollment/enroll').send({deviceId, authorization, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
    return {res, key};
  }
  async function enrolledAgent(u, deviceId) {
    const a = await authorize(u, deviceId);
    expect(a.status).toBe(200);
    const {res, key} = await agentEnroll(a.body.authorization, deviceId);
    expect(res.status).toBe(201);
    return {deviceId, key, keyId: res.body.keyId};
  }

  // A device-only signed request: NO Authorization header.
  function deviceRequest(device, method, target, body, {extra = {}, badSignature = false} = {}) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const nonce = crypto.randomBytes(12).toString('hex');
    const timestamp = Date.now();
    const message = canonical({method, target, deviceId: device.deviceId, nonce, timestamp, body: Buffer.from(raw)});
    let signature = crypto.sign('sha256', Buffer.from(message), device.key.privateKey).toString('base64url');
    if (badSignature) signature = Buffer.from(signature, 'base64url').reverse().toString('base64url');
    const headers = {'x-r6-key-id': device.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': device.deviceId, 'x-r6-signature': signature, ...extra};
    let req = request(app)[method.toLowerCase()](target).set(headers);
    if (body !== undefined) req = req.set('Content-Type', 'application/json').send(raw);
    return req;
  }
  const pull = (device, opts) => deviceRequest(device, 'POST', '/api/v1/r7/agent/commands/pull', undefined, opts);

  async function queueLock(ownerId, deviceId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO r7.commands(id,owner_id,device_id,action,request_key,expires_at) VALUES($1,$2,$3,'LOCK_DEVICE',$4,now()+interval '5 minutes')`, [id, ownerId, deviceId, `rk-${id}-xxxxxxxx`]);
    return id;
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_r6_agent_apps_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-r6-agent-apps', COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket', AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      R6_ANDROID_APP_ID: MOBILE, R6_ANDROID_CERT_DIGESTS: MOBILE_DIGEST, R6_AGENT_SIGNING: 'enrolled',
    });
    delete process.env.R6_ANDROID_ROOTS_FILE;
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
    registry = require('../src/r6/agent-applications.cjs');
    await registry.register(db, {packageName: AGENT, certDigests: [AGENT_DIGEST], note: 'test agent'});
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('the registry', () => {
    it('only holds well-formed package names and SHA-256 digests', async () => {
      await expect(registry.register(db, {packageName: 'not a package', certDigests: [AGENT_DIGEST]})).rejects.toMatchObject({code: 'BAD_APPLICATION'});
      await expect(registry.register(db, {packageName: 'com.example.x', certDigests: []})).rejects.toMatchObject({code: 'BAD_APPLICATION'});
      await expect(registry.register(db, {packageName: 'com.example.x', certDigests: ['abc']})).rejects.toMatchObject({code: 'BAD_APPLICATION'});
      await expect(db.query(`INSERT INTO r6_agent_applications(platform,package_name,cert_digests) VALUES('android','com.example.y','{zz}')`)).rejects.toThrow();
    });
  });

  describe('enrollment through an owner-issued authorization', () => {
    it('enrolls the approved agent with no account token, binds the key to the authorizing owner, and the agent then pulls and acknowledges a lock', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const a = await authorize(u, deviceId);
      expect(a.status).toBe(200);
      expect(a.body).toMatchObject({purpose: 'enroll', packageName: AGENT});
      const {res, key} = await agentEnroll(a.body.authorization, deviceId);
      expect(res.status).toBe(201);
      const row = (await db.query(`SELECT user_id, application_id FROM r6_device_keys WHERE id=$1`, [res.body.keyId])).rows[0];
      expect(row.user_id).toBe(u.id);
      expect(row.application_id).toBeTruthy();

      const device = {deviceId, key, keyId: res.body.keyId};
      const commandId = await queueLock(u.id, deviceId);
      const pulled = await pull(device);
      expect(pulled.status).toBe(200);
      expect(pulled.body.commands.map(c => c.id)).toEqual([commandId]);
      const ack = await deviceRequest(device, 'POST', `/api/v1/r7/agent/commands/${commandId}/ack`, {receiptHash: 'a'.repeat(64), outcome: 'executed'});
      expect(ack.status).toBe(200);
      expect((await db.query(`SELECT state FROM r7.commands WHERE id=$1`, [commandId])).rows[0].state).toBe('acknowledged');
    });

    it('an unapproved package cannot be authorized, and an approved one cannot be swapped for another at attestation time', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const unapproved = await authorize(u, deviceId, 'com.attacker.agent');
      expect(unapproved.status).toBe(403);
      expect(unapproved.body.code).toBe('AGENT_APPLICATION_NOT_APPROVED');

      const a = await authorize(u, deviceId);
      const swapped = await agentEnroll(a.body.authorization, deviceId, {pkg: 'com.attacker.agent'});
      expect(swapped.res.status).toBe(403);
      expect(swapped.res.body.code).toBe('ATTESTATION_WRONG_APP');
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(0);

      // the legacy app's package is not an approved agent either, and its enrollment path cannot be used to obtain device-only access
      expect((await authorize(u, deviceId, MOBILE)).status).toBe(403);
    });

    it('the wrong signing certificate is rejected, including an extra unregistered certificate', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const wrong = await agentEnroll((await authorize(u, deviceId)).body.authorization, deviceId, {digestHex: 'ee'.repeat(32)});
      expect(wrong.res.status).toBe(403);
      expect(wrong.res.body.code).toBe('ATTESTATION_WRONG_SIGNER');
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('an attestation for a different challenge than the authorization is rejected', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const a = await authorize(u, deviceId);
      const r = await agentEnroll(a.body.authorization, deviceId, {challenge: 'some-other-challenge'});
      expect(r.res.status).toBe(403);
      expect(r.res.body.code).toBe('ATTESTATION_CHALLENGE_MISMATCH');
    });

    it('an authorization is bound to its device, is single-use, and expires', async () => {
      const u = await createUser(); const deviceA = await createDevice(u.id); const deviceB = await createDevice(u.id);
      const a = await authorize(u, deviceA);
      const wrongDevice = await agentEnroll(a.body.authorization, deviceB);
      expect(wrongDevice.res.status).toBe(403);
      expect(wrongDevice.res.body.code).toBe('CHALLENGE_INVALID');
      expect((await agentEnroll(a.body.authorization, deviceA)).res.status).toBe(201);
      expect((await agentEnroll(a.body.authorization, deviceA)).res.status).toBe(403); // spent

      const expired = await authorize(u, deviceB);
      await db.query(`UPDATE r6_challenges SET expires_at = now() - interval '1 second' WHERE device_id=$1 AND kind='agent_authorization'`, [deviceB]);
      expect((await agentEnroll(expired.body.authorization, deviceB)).res.status).toBe(403);
    });

    it('an unauthorized owner cannot authorize or enroll: not their device, no recent authentication, no session, or the device changed hands', async () => {
      const owner = await createUser(); const other = await createUser(); const stale = await createUser({stepUp: false});
      const deviceId = await createDevice(owner.id); const staleDevice = await createDevice(stale.id);
      expect((await authorize(other, deviceId)).status).toBe(404);
      expect((await authorize(stale, staleDevice)).status).toBe(403);
      expect((await anon('post', '/api/v1/device-agent/enrollment/authorize').send({deviceId, packageName: AGENT})).status).toBe(401);

      // the owner authorizes, then the device is transferred away before the agent enrolls: the authorization no longer holds
      const a = await authorize(owner, deviceId);
      await db.query(`UPDATE devices SET "userId"=$1 WHERE id=$2`, [other.id, deviceId]);
      const late = await agentEnroll(a.body.authorization, deviceId);
      expect(late.res.status).toBe(404);
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('with one code and many simultaneous enrollments, exactly one succeeds and exactly one key exists', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const a = await authorize(u, deviceId);
      // Eight devices-worth of evidence, each with its own key, all presenting the same single-use code at the same moment.
      const attempts = Array.from({length: 8}, () => {
        const key = fx.ec(); const built = fx.androidChain({challenge: a.body.authorization, pkg: AGENT, digestHex: AGENT_DIGEST, leafKey: key});
        return {key, built};
      });
      // every chain has its own root; trust all of them (each PEM ends with a newline)
      process.env.R6_ANDROID_ROOTS_PEM = attempts.map(x => x.built.rootPem).join('');
      const results = await Promise.all(attempts.map(({key, built}) => anon('post', '/api/v1/device-agent/enrollment/enroll')
        .send({deviceId, authorization: a.body.authorization, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})})));
      const statuses = results.map(r => r.status).sort();
      expect(statuses.filter(s => s === 201)).toHaveLength(1);
      expect(statuses.filter(s => s === 403)).toHaveLength(7);
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).rows[0].c).toBe(1);
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(1);
    });

    it('the enrollment request cannot choose its owner', async () => {
      const owner = await createUser(); const attacker = await createUser();
      const deviceId = await createDevice(owner.id);
      const a = await authorize(owner, deviceId);
      const key = fx.ec(); const built = fx.androidChain({challenge: a.body.authorization, pkg: AGENT, digestHex: AGENT_DIGEST, leafKey: key});
      process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
      // the attacker's token and an explicit userId are both ignored; the key still belongs to the authorizing owner
      const res = await as(attacker, 'post', '/api/v1/device-agent/enrollment/enroll').send({deviceId, userId: attacker.id, authorization: a.body.authorization, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
      expect(res.status).toBe(201);
      expect((await db.query(`SELECT user_id FROM r6_device_keys WHERE id=$1`, [res.body.keyId])).rows[0].user_id).toBe(owner.id);
    });
  });

  describe('device-only authentication of lock commands', () => {
    it('refuses unsigned requests, tampered signatures, the wrong device, and another device\'s commands', async () => {
      const u = await createUser(); const dA = await createDevice(u.id); const dB = await createDevice(u.id);
      const a = await enrolledAgent(u, dA); const b = await enrolledAgent(u, dB);
      const cmdA = await queueLock(u.id, dA);

      expect((await anon('post', '/api/v1/r7/agent/commands/pull')).status).toBe(401);
      expect((await pull(a, {badSignature: true})).status).toBe(403);
      // device A's key presented for device B
      expect((await pull({deviceId: dB, key: a.key, keyId: a.keyId})).status).toBe(403);
      // device B can neither see nor acknowledge A's command
      expect((await pull(b)).body.commands).toEqual([]);
      const steal = await deviceRequest(b, 'POST', `/api/v1/r7/agent/commands/${cmdA}/ack`, {receiptHash: 'b'.repeat(64), outcome: 'executed'});
      expect(steal.status).toBe(404);
      expect((await db.query(`SELECT state FROM r7.commands WHERE id=$1`, [cmdA])).rows[0].state).toBe('pending');
    });

    it('a replayed request is refused', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const dev = await enrolledAgent(u, d);
      const nonce = 'n'.repeat(24); const ts = Date.now(); const target = '/api/v1/r7/agent/commands/pull';
      const message = canonical({method: 'POST', target, deviceId: d, nonce, timestamp: ts, body: Buffer.alloc(0)});
      const headers = {'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(ts), 'x-r6-device-id': d, 'x-r6-signature': crypto.sign('sha256', Buffer.from(message), dev.key.privateKey).toString('base64url')};
      expect((await request(app).post(target).set(headers)).status).toBe(200);
      expect((await request(app).post(target).set(headers)).status).toBe(409);
    });

    it('the owner is derived from the device record: client-supplied identity headers change nothing, and a transferred device stops working', async () => {
      const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id);
      const dev = await enrolledAgent(u, d);
      const cmd = await queueLock(u.id, d);
      const res = await pull(dev, {extra: {'x-user': other.id, 'x-user-id': other.id, 'x-owner-id': other.id}});
      expect(res.status).toBe(200);
      expect(res.body.commands.map(c => c.id)).toEqual([cmd]);
      await db.query(`UPDATE devices SET "userId"=$1 WHERE id=$2`, [other.id, d]);
      expect((await pull(dev)).status).toBe(403);
    });

    it('a revoked key cannot pull, acknowledge, or report a result', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const dev = await enrolledAgent(u, d);
      const cmd = await queueLock(u.id, d);
      expect((await as(u, 'post', '/api/v1/device-agent/attestation/revoke').send({deviceId: d})).body.revoked).toBe(1);
      expect((await pull(dev)).status).toBe(403);
      expect((await deviceRequest(dev, 'POST', `/api/v1/r7/agent/commands/${cmd}/ack`, {receiptHash: 'c'.repeat(64), outcome: 'executed'})).status).toBe(403);
      expect((await deviceRequest(dev, 'POST', `/api/v1/r7/agent/commands/${cmd}/result`, {evidence: {}})).status).toBe(403);
      expect((await db.query(`SELECT state FROM r7.commands WHERE id=$1`, [cmd])).rows[0].state).toBe('pending');
    });

    it('revoking the application revokes its keys at once, and the application cannot enroll again until it is re-approved', async () => {
      await registry.register(db, {packageName: 'com.isavecloud.agent2', certDigests: ['12'.repeat(32)]});
      const u = await createUser(); const d = await createDevice(u.id);
      const a = await authorize(u, d, 'com.isavecloud.agent2');
      const {res, key} = await agentEnroll(a.body.authorization, d, {pkg: 'com.isavecloud.agent2', digestHex: '12'.repeat(32)});
      expect(res.status).toBe(201);
      const dev = {deviceId: d, key, keyId: res.body.keyId};
      expect((await pull(dev)).status).toBe(200);
      expect(await registry.revoke(db, {packageName: 'com.isavecloud.agent2'})).toEqual({revoked: 1, keys: 1});
      expect((await pull(dev)).status).toBe(403);
      expect((await authorize(u, d, 'com.isavecloud.agent2')).body.code).toBe('AGENT_APPLICATION_NOT_APPROVED');
    });

    it('hardening policy end to end: owner requests, the key-authenticated agent pulls and reports, the owner sees requested vs read-back', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = now() WHERE "userId"=$1`, [u.id]);
      const dev = await enrolledAgent(u, d);
      const base = `/api/v1/r7/devices/${d}/hardening`;
      expect((await as(u, 'put', base).send({restrictions: ['DISALLOW_WIPE_DATA']})).status).toBe(400);
      const put = await as(u, 'put', base).send({restrictions: ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT']});
      expect(put.status).toBe(202);
      const asked = await as(u, 'get', base);
      expect(asked.body.restrictions).toEqual({DISALLOW_FACTORY_RESET: 'requested', DISALLOW_SAFE_BOOT: 'requested'});

      expect((await anon('post', '/api/v1/r7/agent/hardening/pull')).status).toBe(401); // no key, no policy
      const pulled = await deviceRequest(dev, 'POST', '/api/v1/r7/agent/hardening/pull');
      expect(pulled.status).toBe(200);
      expect(pulled.body).toMatchObject({version: 1, apply: ['DISALLOW_FACTORY_RESET', 'DISALLOW_SAFE_BOOT'], remove: []});

      const report = {version: 1, managementMode: 'DEVICE_OWNER', apiLevel: 33, observedAt: new Date().toISOString(), frp: {state: 'not_configured', readBack: false},
        restrictions: {DISALLOW_FACTORY_RESET: {accepted: true, readBack: true}, DISALLOW_SAFE_BOOT: {accepted: true, readBack: false}}};
      const sent = await deviceRequest(dev, 'POST', '/api/v1/r7/agent/hardening/report', {report});
      expect(sent.status).toBe(200);
      const after = await as(u, 'get', base);
      expect(after.body.restrictions).toEqual({DISALLOW_FACTORY_RESET: 'readback_confirmed', DISALLOW_SAFE_BOOT: 'applied_unconfirmed'});
      expect(after.body.note).toMatch(/cannot prevent every recovery-mode/);

      // another owner cannot read or change it; a device without a key for this device cannot report
      const other = await createUser();
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = now() WHERE "userId"=$1`, [other.id]);
      expect((await as(other, 'get', base)).status).toBe(404);
      expect((await as(other, 'put', base).send({restrictions: []})).status).toBe(403);
    });

    it('a key from the original app (no agent application) cannot use the device-only route, and the owner-session route still works for it', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const ch = await as(u, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId: d});
      const key = fx.ec(); const built = fx.androidChain({challenge: ch.body.challenge, pkg: MOBILE, digestHex: MOBILE_DIGEST, leafKey: key});
      process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
      const enrolled = await as(u, 'post', '/api/v1/device-agent/attestation/enroll').send({platform: 'android', deviceId: d, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
      expect(enrolled.status).toBe(201);
      const dev = {deviceId: d, key, keyId: enrolled.body.keyId};
      const deviceOnly = await pull(dev);
      expect(deviceOnly.status).toBe(403);
      expect(deviceOnly.body.code).toBe('AGENT_APPLICATION_NOT_APPROVED');
      const withSession = await deviceRequest(dev, 'POST', '/api/v1/r7/agent/commands/pull', undefined, {extra: {Authorization: `Bearer ${u.token}`}});
      expect(withSession.status).toBe(200);
    });

    it('a different application cannot replace an existing key without the owner revoking it first', async () => {
      await registry.register(db, {packageName: 'com.isavecloud.agent3', certDigests: ['34'.repeat(32)]});
      const u = await createUser(); const d = await createDevice(u.id);
      await enrolledAgent(u, d);
      const other = await authorize(u, d, 'com.isavecloud.agent3');
      expect(other.status).toBe(409);
      expect(other.body.code).toBe('KEY_ALREADY_ENROLLED');
      expect((await authorize(u, d)).body.purpose).toBe('rotate'); // the same application may rotate
    });
  });
});

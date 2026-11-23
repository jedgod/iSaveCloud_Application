/**
 * v8.4: device attestation (R6) end to end over HTTP on a throwaway scratch database. Opt in with RUN_DB_TESTS=1.
 * Attestation evidence is synthetic (see helpers/r6-fixtures.js); this proves enrollment, enforcement, replay and rotation logic.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const fx = require('./helpers/r6-fixtures');
const {canonical} = require('../src/r6/crypto.cjs');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const PKG = 'com.isavecloud.mobile';
const DIGEST = 'ab'.repeat(32);

describeDb('v8.4 device attestation (real PostgreSQL)', () => {
  let scratch, app, db, signAccessToken, rootPem;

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

  // Runs the real flow: challenge -> hardware-attested key -> enroll. Returns the device's private key for signing.
  async function enroll(u, deviceId, over = {}) {
    const ch = await as(u, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId});
    expect(ch.status).toBe(200);
    const key = over.key || fx.ec();
    const built = fx.androidChain({challenge: over.challenge || ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: key, ...over.chain});
    rootPem = built.rootPem;
    process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
    const res = await as(u, 'post', '/api/v1/device-agent/attestation/enroll').send({platform: 'android', deviceId, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
    return {res, key, challenge: ch.body, keyId: res.body.keyId};
  }

  // Sign exactly the bytes sent, over the exact request target.
  function signed(u, device, method, target, body) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const nonce = crypto.randomBytes(12).toString('hex');
    const timestamp = device.timestamp || Date.now();
    const message = canonical({method, target, deviceId: device.deviceId, nonce, timestamp, body: Buffer.from(raw)});
    const signature = crypto.sign('sha256', Buffer.from(message), device.key.privateKey).toString('base64url');
    const headers = {'x-r6-key-id': device.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': device.deviceId, 'x-r6-signature': device.badSignature ? Buffer.from(signature, 'base64url').reverse().toString('base64url') : signature};
    // The supertest request is created lazily: an unsent supertest request keeps an HTTP server open and hangs the run.
    const send = () => {
      let req = as(u, method.toLowerCase(), target).set(headers);
      if (body !== undefined) req = req.set('Content-Type', 'application/json').send(raw);
      return req;
    };
    return {nonce, send};
  }

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v84_attestation_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v84-attestation', COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket', AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      R6_ANDROID_APP_ID: PKG, R6_ANDROID_CERT_DIGESTS: DIGEST, R6_AGENT_SIGNING: 'enrolled',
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
    expect((await db.query(`SELECT to_regclass('r6_device_keys') t`)).rows[0].t).toBeTruthy(); // the repo migration created the R6 tables
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    if (process.env.V84_DEBUG === '1') console.log('POOL', db.totalCount, db.idleCount, db.waitingCount);
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('enrollment', () => {
    it('enrolls a hardware-attested key for the owner, records it, and reports status', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const {res} = await enroll(u, deviceId);
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('enrolled');
      const status = await as(u, 'get', `/api/v1/device-agent/attestation/status?deviceId=${deviceId}`);
      expect(status.body).toMatchObject({enrolled: true, platform: 'android'});
      expect((await db.query(`SELECT action, outcome FROM r6_audit WHERE device_id=$1`, [deviceId])).rows).toEqual([{action: 'enroll', outcome: 'accepted'}]);
    });

    it('fails closed (503) when no attestation trust anchor is configured', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const ch = await as(u, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId});
      const saved = process.env.R6_ANDROID_ROOTS_PEM; delete process.env.R6_ANDROID_ROOTS_PEM;
      const key = fx.ec(); const built = fx.androidChain({challenge: ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: key});
      const res = await as(u, 'post', '/api/v1/device-agent/attestation/enroll').send({platform: 'android', deviceId, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
      process.env.R6_ANDROID_ROOTS_PEM = saved;
      expect(res.status).toBe(503);
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('rejects another user, a spent or wrong challenge, a missing step-up, and forged evidence', async () => {
      const owner = await createUser(); const other = await createUser(); const noStepUp = await createUser({stepUp: false});
      const deviceId = await createDevice(owner.id); const otherDevice = await createDevice(noStepUp.id);
      expect((await as(other, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId})).status).toBe(404);

      const first = await enroll(owner, deviceId);
      expect(first.res.status).toBe(201);
      // the same challenge cannot be used twice
      const replay = await as(owner, 'post', '/api/v1/device-agent/attestation/enroll').send({platform: 'android', deviceId, challenge: first.challenge.challenge, publicKeyPem: fx.pem(first.key.publicKey), evidence: '{}'});
      expect(replay.status).toBe(403);

      const ch = await as(noStepUp, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId: otherDevice});
      const k = fx.ec(); const b = fx.androidChain({challenge: ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: k});
      const body = {platform: 'android', deviceId: otherDevice, challenge: ch.body.challenge, publicKeyPem: fx.pem(k.publicKey), evidence: JSON.stringify({chain: b.chain})};
      const stepUp = await as(noStepUp, 'post', '/api/v1/device-agent/attestation/enroll').send(body);
      expect(stepUp.status).toBe(403);
      expect(stepUp.body.code).toMatch(/STEP_UP_REQUIRED/); // owner step-up required
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1`, [otherDevice])).rows[0].c).toBe(0);

      // evidence for a different challenge (e.g. captured earlier) is rejected and the challenge is burned
      const owner2 = await createUser(); const dev2 = await createDevice(owner2.id);
      const bad = await enroll(owner2, dev2, {chain: {challenge: 'a-different-challenge'}});
      expect(bad.res.status).toBe(403);
      expect(bad.res.body.code).toBe('ATTESTATION_CHALLENGE_MISMATCH');
    });

    it('a second enrollment without rotation is a rotation, and rotation revokes the previous key', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const a = await enroll(u, deviceId);
      expect(a.res.status).toBe(201);
      const b = await enroll(u, deviceId);
      expect(b.res.status).toBe(201);
      expect(b.res.body.status).toBe('rotated');
      const rows = (await db.query(`SELECT id, status FROM r6_device_keys WHERE device_id=$1 ORDER BY created_at`, [deviceId])).rows;
      expect(rows.map(r => r.status)).toEqual(['revoked', 'active']);
      // the old key can no longer sign
      const old = signed(u, {deviceId, key: a.key, keyId: a.keyId}, 'GET', `/api/v1/device-agent/pending-commands?deviceId=${deviceId}`);
      expect((await old.send()).status).toBe(403);
    });
  });

  describe('signed device-agent requests', () => {
    let u, deviceId, dev;
    beforeAll(async () => {
      u = await createUser(); deviceId = await createDevice(u.id);
      const e = await enroll(u, deviceId);
      dev = {deviceId, key: e.key, keyId: e.keyId};
    });

    it('accepts a correctly signed GET and POST, and the business handler runs', async () => {
      const target = `/api/v1/device-agent/pending-commands?deviceId=${deviceId}`;
      expect((await signed(u, dev, 'GET', target).send()).status).toBe(200);
      const hb = await signed(u, dev, 'POST', '/api/v1/device-agent/heartbeat', {deviceId, battery: 80}).send();
      expect(hb.status).toBe(201);
    });

    it('an enrolled device cannot be downgraded: an unsigned request is refused', async () => {
      expect((await as(u, 'get', `/api/v1/device-agent/pending-commands?deviceId=${deviceId}`)).status).toBe(401);
      expect((await as(u, 'post', '/api/v1/device-agent/heartbeat').send({deviceId, battery: 1})).status).toBe(401);
    });

    it('rejects replay, stale timestamps, bad signatures, a changed body or query, and another device', async () => {
      const target = `/api/v1/device-agent/pending-commands?deviceId=${deviceId}`;
      const one = signed(u, dev, 'GET', target);
      expect((await one.send()).status).toBe(200);
      const replayed = await as(u, 'get', target).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': one.nonce, 'x-r6-timestamp': String(Date.now()), 'x-r6-device-id': deviceId, 'x-r6-signature': 'AAAA'});
      expect(replayed.status).toBe(403); // wrong signature for this timestamp (and the nonce is not reusable anyway)
      expect((await signed(u, {...dev, timestamp: Date.now() - 120000}, 'GET', target).send()).status).toBe(401);
      expect((await signed(u, {...dev, badSignature: true}, 'GET', target).send()).status).toBe(403);

      // exact replay of a previously accepted signed request
      const raw = JSON.stringify({deviceId, battery: 70});
      const nonce = 'fixed-nonce-1'; const ts = Date.now();
      const sig = crypto.sign('sha256', Buffer.from(canonical({method: 'POST', target: '/api/v1/device-agent/heartbeat', deviceId, nonce, timestamp: ts, body: Buffer.from(raw)})), dev.key.privateKey).toString('base64url');
      const send = (payload) => as(u, 'post', '/api/v1/device-agent/heartbeat').set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(ts), 'x-r6-device-id': deviceId, 'x-r6-signature': sig, 'Content-Type': 'application/json'}).send(payload);
      expect((await send(raw)).status).toBe(201);
      expect((await send(raw)).status).toBe(409); // replay
      const tampered = await as(u, 'post', '/api/v1/device-agent/heartbeat').set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': 'fixed-nonce-2', 'x-r6-timestamp': String(ts), 'x-r6-device-id': deviceId, 'x-r6-signature': sig, 'Content-Type': 'application/json'}).send(raw);
      expect(tampered.status).toBe(403); // signature was for a different nonce
      const bodyChanged = await as(u, 'post', '/api/v1/device-agent/heartbeat').set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(ts), 'x-r6-device-id': deviceId, 'x-r6-signature': sig, 'Content-Type': 'application/json'}).send(JSON.stringify({deviceId, battery: 1}));
      expect([403, 409]).toContain(bodyChanged.status);

      // a query changed after signing, and a header/body device mismatch
      const q = signed(u, dev, 'GET', target);
      const changedQuery = await as(u, 'get', `${target}&x=1`).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': q.nonce, 'x-r6-timestamp': String(Date.now()), 'x-r6-device-id': deviceId, 'x-r6-signature': 'AAAA'});
      expect(changedQuery.status).toBe(403);
      const otherDevice = await createDevice(u.id);
      const mismatch = signed(u, dev, 'GET', `/api/v1/device-agent/pending-commands?deviceId=${otherDevice}`);
      expect((await mismatch.send()).status).toBe(400);
    });

    it('command reports resolve the device from the command: another device\'s key cannot report on it', async () => {
      const otherDeviceId = await createDevice(u.id);
      const cmd = crypto.randomUUID();
      await db.query(`INSERT INTO device_commands (id,"userId","deviceId",command,status) VALUES ($1,$2,$3,'SECURITY_SCAN','SENT')`, [cmd, u.id, otherDeviceId]);
      // a request signed by dev for a command issued to another device is refused, and the command is untouched:
      const target = '/api/v1/device-agent/security-scan-status';
      const wrong = signed(u, dev, 'POST', target, {commandId: cmd, status: 'ACKNOWLEDGED'});
      const res = await wrong.send();
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('DEVICE_MISMATCH');
      expect((await db.query(`SELECT status FROM device_commands WHERE id=$1`, [cmd])).rows[0].status).toBe('SENT');
    });

    it('revocation by the owner (step-up) sends the device back to unenrolled; lost-device recovery is a fresh enrollment', async () => {
      const owner = await createUser(); const d = await createDevice(owner.id);
      const e = await enroll(owner, d);
      expect((await as(owner, 'post', '/api/v1/device-agent/attestation/revoke').send({deviceId: d})).body.revoked).toBe(1);
      expect((await signed(owner, {deviceId: d, key: e.key, keyId: e.keyId}, 'GET', `/api/v1/device-agent/pending-commands?deviceId=${d}`).send()).status).toBe(200); // unenrolled devices still pass in 'enrolled' mode
      const again = await enroll(owner, d);
      expect(again.res.body.status).toBe('enrolled');
    });
  });

  describe('required mode', () => {
    it('refuses device-agent requests from devices that are not enrolled, but leaves HMAC-authenticated endpoints alone', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      process.env.R6_AGENT_SIGNING = 'required';
      try {
        const res = await as(u, 'get', `/api/v1/device-agent/pending-commands?deviceId=${d}`);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('DEVICE_NOT_ENROLLED');
        // retired + HMAC endpoints are outside the session-signature scheme
        expect((await request(app).post('/api/v1/device-agent/command-status').send({})).status).toBe(410);
        expect((await request(app).get('/api/v1/device-agent/commands/anything').set('x-agent-authorization', 'bad')).status).not.toBe(403);
      } finally {
        process.env.R6_AGENT_SIGNING = 'enrolled';
      }
    });
  });
});

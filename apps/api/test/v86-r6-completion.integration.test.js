/**
 * v8.6: R6 completion over HTTP on a throwaway scratch database. Opt in with RUN_DB_TESTS=1.
 * Covers: shared rate limits (fail closed), iOS App Attest enrollment + assertions + counters, external path prefix, signature-failure
 * throttling, signed audit checkpoints, and the staff ownership-dispute workflow. Evidence is synthetic (helpers/r6-fixtures.js).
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
const IOS_APP = 'TEAM123456.com.isavecloud.mobile';
const R7 = '/api/v1/r7';
const R6 = '/api/v1/device-agent';

describeDb('v8.6 R6 completion (real PostgreSQL)', () => {
  let scratch, app, db, signAccessToken;

  async function createUser({role = 'USER', mfa = true, departments = ['security']} = {}) {
    const id = crypto.randomUUID();
    const email = `person-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file) VALUES ($1,$2,'T',TRUE,$3,'pro','pro','active',25,3,TRUE)`, [id, email, role]);
    // Staff reach other departments only through explicit grants (security/operations-permissions.js); dispute review needs "security".
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb`);
    if (role === 'STAFF') await db.query(`UPDATE users SET operations_permissions = $2::jsonb WHERE id = $1`, [id, JSON.stringify(departments)]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,$3,$4,$5,now(),$6)`, [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, email, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});

  async function enrollAndroid(u, deviceId) {
    const ch = await as(u, 'post', `${R6}/attestation/challenge`).send({deviceId});
    const key = fx.ec();
    const built = fx.androidChain({challenge: ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: key});
    process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
    const res = await as(u, 'post', `${R6}/attestation/enroll`).send({platform: 'android', deviceId, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
    expect(res.status).toBe(201);
    return {deviceId, key, keyId: res.body.keyId};
  }
  const androidSigned = (u, dev, method, target, {signTarget, body, tamper} = {}) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const nonce = crypto.randomBytes(12).toString('hex'); const timestamp = Date.now();
    const message = canonical({method, target: signTarget || target, deviceId: dev.deviceId, nonce, timestamp, body: Buffer.from(raw)});
    let signature = crypto.sign('sha256', Buffer.from(message), dev.key.privateKey).toString('base64url');
    if (tamper) signature = Buffer.from(signature, 'base64url').reverse().toString('base64url');
    let req = as(u, method.toLowerCase(), target).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': dev.deviceId, 'x-r6-signature': signature});
    if (body !== undefined) req = req.set('Content-Type', 'application/json').send(raw);
    return req;
  };

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v86_r6_completion_test');
    const checkpointKey = crypto.generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'});
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v86-r6-completion', COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket', AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      R6_ANDROID_APP_ID: PKG, R6_ANDROID_CERT_DIGESTS: DIGEST, R6_IOS_APP_ID: IOS_APP, R6_AGENT_SIGNING: 'enrolled', R7_CHECKPOINT_PRIVATE_KEY_PEM: checkpointKey,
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
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema();
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('shared rate limiting', () => {
    it('limits enrollment challenges per user across requests, using counters in the database', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      // Fixed one-minute windows: send one concurrent burst (fast even on a loaded machine) so it lands in one window,
      // and retry the burst once if a boundary split it.
      const burst = async () => (await Promise.all(Array.from({length: 30}, () => as(u, 'post', `${R6}/attestation/challenge`).send({deviceId})))).map((r) => r.status);
      let codes = await burst();
      if (!codes.includes(429)) codes = codes.concat(await burst());
      expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
      expect(codes.filter((c) => c === 200).length).toBeGreaterThanOrEqual(20);
      expect((await db.query(`SELECT count(*)::int c FROM r6_rate_limits`)).rows[0].c).toBeGreaterThan(0);
      const other = await createUser(); const otherDevice = await createDevice(other.id);
      expect((await as(other, 'post', `${R6}/attestation/challenge`).send({deviceId: otherDevice})).status).toBe(200); // another user is unaffected
    });

    it('FAILS CLOSED: with the limiter store unavailable, enrollment endpoints refuse instead of allowing', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      await db.query('ALTER TABLE r6_rate_limits RENAME TO r6_rate_limits_off');
      try {
        const res = await as(u, 'post', `${R6}/attestation/challenge`).send({deviceId});
        expect(res.status).toBe(503);
        expect(res.body.code).toBe('DEVICE_RATE_LIMIT_UNAVAILABLE');
        expect((await db.query(`SELECT count(*)::int c FROM r6_challenges WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(0);
      } finally {
        await db.query('ALTER TABLE r6_rate_limits_off RENAME TO r6_rate_limits');
      }
    });

    it('repeated invalid signatures from one device are throttled, even when a later request is valid', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const dev = await enrollAndroid(u, deviceId);
      const target = `${R6}/pending-commands?deviceId=${deviceId}`;
      for (let i = 0; i < 20; i += 1) expect((await androidSigned(u, dev, 'GET', target, {tamper: true})).status).toBe(403);
      const valid = await androidSigned(u, dev, 'GET', target);
      expect(valid.status).toBe(429);
      expect(valid.body.code).toBe('DEVICE_RATE_LIMITED');
      const quiet = await createDevice(u.id); const dev2 = await enrollAndroid(u, quiet);
      expect((await androidSigned(u, dev2, 'GET', `${R6}/pending-commands?deviceId=${quiet}`)).status).toBe(200); // other devices unaffected
    });
  });

  describe('iOS App Attest', () => {
    async function enrollIos(u, deviceId, over = {}) {
      const ch = await as(u, 'post', `${R6}/attestation/challenge`).send({deviceId});
      const built = fx.appleAttestation({appId: IOS_APP, challenge: ch.body.challenge, ...over});
      process.env.R6_APPLE_ROOT_PEM = built.rootPem;
      const res = await as(u, 'post', `${R6}/attestation/enroll`).send({platform: 'ios', deviceId, challenge: ch.body.challenge, evidence: JSON.stringify({keyId: built.keyId, attestation: built.attestation}), ...(over.body || {})});
      return {res, built, challenge: ch.body.challenge};
    }
    const assertionRequest = (u, dev, counter, {target, nonce} = {}) => {
      const t = target || `${R6}/pending-commands?deviceId=${dev.deviceId}`;
      const n = nonce || crypto.randomBytes(12).toString('hex'); const ts = Date.now();
      const message = canonical({method: 'GET', target: t, deviceId: dev.deviceId, nonce: n, timestamp: ts, body: Buffer.alloc(0)});
      const assertion = fx.appleAssertion({appId: IOS_APP, message, counter, privateKey: dev.leaf.privateKey});
      return as(u, 'get', t).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': n, 'x-r6-timestamp': String(ts), 'x-r6-device-id': dev.deviceId, 'x-r6-signature': assertion});
    };

    it('enrolls from the attestation alone (the server takes the key from the certificate), then accepts assertions with an increasing counter', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const {res, built} = await enrollIos(u, deviceId);
      expect(res.status).toBe(201);
      const stored = (await db.query(`SELECT platform, public_key_pem FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).rows[0];
      expect(stored.platform).toBe('ios');
      expect(stored.public_key_pem.trim()).toBe(fx.pem(built.leaf.publicKey).trim());
      const dev = {deviceId, keyId: res.body.keyId, leaf: built.leaf};

      expect((await assertionRequest(u, dev, 1)).status).toBe(200);
      expect((await assertionRequest(u, dev, 1)).status).toBe(409); // counter did not advance
      expect((await assertionRequest(u, dev, 3)).status).toBe(200);
      expect((await assertionRequest(u, dev, 2)).status).toBe(409); // counter went backwards
      expect((await db.query(`SELECT sign_counter FROM r6_device_keys WHERE id=$1`, [dev.keyId])).rows[0].sign_counter).toBe('3');
      // an enrolled iOS device cannot fall back to an unsigned request
      expect((await as(u, 'get', `${R6}/pending-commands?deviceId=${deviceId}`)).status).toBe(401);
      // and a different key's assertion is refused
      const forged = fx.appleAssertion({appId: IOS_APP, message: 'x', counter: 9, privateKey: fx.ec().privateKey});
      const bad = await as(u, 'get', `${R6}/pending-commands?deviceId=${deviceId}`).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': 'n1', 'x-r6-timestamp': String(Date.now()), 'x-r6-device-id': deviceId, 'x-r6-signature': forged});
      expect(bad.status).toBe(403);
    });

    it('refuses a client-supplied key on iOS, a wrong challenge, a wrong app id, and an unpinned root', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      expect((await enrollIos(u, deviceId, {body: {publicKeyPem: fx.pem(fx.ec().publicKey)}})).res.status).toBe(400);
      expect((await enrollIos(u, deviceId, {wrongNonce: true})).res.body.code).toBe('APPLE_NONCE_MISMATCH');
      const u2 = await createUser(); const d2 = await createDevice(u2.id);
      const ch = await as(u2, 'post', `${R6}/attestation/challenge`).send({deviceId: d2});
      const other = fx.appleAttestation({appId: 'OTHER.app', challenge: ch.body.challenge});
      process.env.R6_APPLE_ROOT_PEM = other.rootPem;
      const wrongApp = await as(u2, 'post', `${R6}/attestation/enroll`).send({platform: 'ios', deviceId: d2, challenge: ch.body.challenge, evidence: JSON.stringify({keyId: other.keyId, attestation: other.attestation})});
      expect(wrongApp.body.code).toBe('APPLE_WRONG_APP');
      const u3 = await createUser(); const d3 = await createDevice(u3.id);
      const ch3 = await as(u3, 'post', `${R6}/attestation/challenge`).send({deviceId: d3});
      const real = fx.appleAttestation({appId: IOS_APP, challenge: ch3.body.challenge});
      process.env.R6_APPLE_ROOT_PEM = fx.appleAttestation({appId: IOS_APP, challenge: 'x'}).rootPem; // a different root is pinned
      const unpinned = await as(u3, 'post', `${R6}/attestation/enroll`).send({platform: 'ios', deviceId: d3, challenge: ch3.body.challenge, evidence: JSON.stringify({keyId: real.keyId, attestation: real.attestation})});
      expect(unpinned.body.code).toBe('APPLE_UNTRUSTED_ROOT');
      expect((await db.query(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=ANY($1)`, [[deviceId, d2, d3]])).rows[0].c).toBe(0);
    });

    it('reinstall recovery: enrolling again is a rotation that revokes the lost key', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      const first = await enrollIos(u, deviceId);
      const second = await enrollIos(u, deviceId);
      expect(second.res.status).toBe(201);
      expect(second.res.body.status).toBe('rotated');
      expect((await db.query(`SELECT status FROM r6_device_keys WHERE device_id=$1 ORDER BY created_at`, [deviceId])).rows.map((r) => r.status)).toEqual(['revoked', 'active']);
      void first;
    });
  });

  describe('external request path', () => {
    it('signs the externally visible path when a fixed prefix is configured, and never trusts forwarding headers', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const dev = await enrollAndroid(u, deviceId);
      const target = `${R6}/pending-commands?deviceId=${deviceId}`;
      process.env.R6_EXTERNAL_PATH_PREFIX = '/isave';
      try {
        expect((await androidSigned(u, dev, 'GET', target, {signTarget: `/isave${target}`})).status).toBe(200);
        expect((await androidSigned(u, dev, 'GET', target)).status).toBe(403); // signed the internal path: refused
        const spoof = await androidSigned(u, dev, 'GET', target, {signTarget: '/evil/path'}).set('x-forwarded-prefix', '/evil').set('x-original-url', '/evil/path');
        expect(spoof.status).toBe(403);
      } finally {
        delete process.env.R6_EXTERNAL_PATH_PREFIX;
      }
      expect((await androidSigned(u, dev, 'GET', target)).status).toBe(200);
    });
  });

  describe('signed audit checkpoints', () => {
    it('signs only a verifying chain, detects rewritten history and removed entries, and the checkpoint table is append-only', async () => {
      const admin = await createUser({role: 'ADMIN'}); const plain = await createUser();
      const {appendAudit} = require('../src/r7/audit.cjs');
      const add = async (n) => { for (let i = 0; i < n; i += 1) { const c = await db.connect(); try { await c.query('BEGIN'); await appendAudit(c, {ownerId: null, type: 'TEST_EVENT', objectId: crypto.randomUUID(), details: {i}}); await c.query('COMMIT'); } finally { c.release(); } } };
      await add(3);
      expect((await as(plain, 'post', `${R7}/audit/checkpoint`)).status).toBe(403);
      const first = await as(admin, 'post', `${R7}/audit/checkpoint`);
      expect(first.status).toBe(201);
      expect(first.body.created).toBe(true);
      expect((await as(admin, 'post', `${R7}/audit/checkpoint`)).body.created).toBe(false); // nothing new to sign
      await add(2);
      expect((await as(admin, 'post', `${R7}/audit/checkpoint`)).body.created).toBe(true);
      const ok = await as(admin, 'get', `${R7}/audit/checkpoints/verify`);
      expect(ok.body).toMatchObject({ok: true, checkpoints: 2});

      const exported = await as(admin, 'get', `${R7}/audit/checkpoints/export`);
      expect(exported.body.publicKeyPem).toContain('BEGIN PUBLIC KEY');
      expect(exported.body.checkpoints).toHaveLength(2);
      // anyone with the public key can check an exported checkpoint without the API
      const cp = exported.body.checkpoints[0];
      const ok2 = crypto.verify(null, Buffer.from(`R7-CHECKPOINT-V1\n${cp.chain_count}\n${cp.head_hash}`), crypto.createPublicKey(exported.body.publicKeyPem), Buffer.from(cp.signature, 'base64url'));
      expect(ok2).toBe(true);
      const {compareExportToLive} = require('../src/r7/checkpoints.cjs');
      expect(await compareExportToLive(db, exported.body)).toMatchObject({ok: true, checkpoints: 2, uncoveredEntries: 0}); // export agrees with the live chain
      await add(1);
      expect(await compareExportToLive(db, exported.body)).toMatchObject({ok: true, uncoveredEntries: 1}); // new entries after the newest checkpoint are reported, not hidden

      await expect(db.query(`UPDATE r7.audit_checkpoints SET head_hash=repeat('a',64)`)).rejects.toThrow(/append-only/);
      await expect(db.query('DELETE FROM r7.audit_checkpoints')).rejects.toThrow(/append-only/);

      // History rewritten CONSISTENTLY (every hash recomputed, head updated): the chain itself still verifies, but the signed checkpoints no longer match.
      const {stable, sha256} = require('../src/r7/util.cjs');
      await db.query('ALTER TABLE r7.audit_chain DISABLE TRIGGER r7_audit_chain_no_update');
      try {
        const rows = (await db.query('SELECT id, event_id, owner_id, event_type, object_id, details FROM r7.audit_chain ORDER BY id')).rows;
        let prev = '0'.repeat(64);
        for (const [i, row] of rows.entries()) {
          const details = i === 0 ? {forged: true} : row.details;
          const hash = sha256(`${prev}
${stable({eventId: row.event_id, ownerId: row.owner_id, type: row.event_type, objectId: row.object_id, details})}`);
          await db.query('UPDATE r7.audit_chain SET details=$2::jsonb, prev_hash=$3, entry_hash=$4 WHERE id=$1', [row.id, JSON.stringify(details), prev, hash]);
          prev = hash;
        }
        await db.query('UPDATE r7.audit_head SET last_hash=$1 WHERE singleton=true', [prev]);
      } finally {
        await db.query('ALTER TABLE r7.audit_chain ENABLE TRIGGER r7_audit_chain_no_update');
      }
      expect((await as(admin, 'get', `${R7}/audit/verify`)).body.ok).toBe(true); // the hash chain alone cannot see a consistent rewrite
      const rewritten = await as(admin, 'get', `${R7}/audit/checkpoints/verify`);
      expect(rewritten.body.ok).toBe(false);
      const live = await compareExportToLive(db, exported.body);
      expect(live.ok).toBe(false);
      expect(live.problems.map((p) => p.reason).join(' ')).toMatch(/history changed/);
      expect(rewritten.body.problems.map((p) => p.reason)).toEqual(expect.arrayContaining(['audit history changed after this checkpoint']));
    });

    it('never signs a chain that does not verify', async () => {
      const admin = await createUser({role: 'ADMIN'});
      await db.query('ALTER TABLE r7.audit_chain DISABLE TRIGGER r7_audit_chain_no_update');
      try {
        await db.query(`UPDATE r7.audit_chain SET details='{"forged":"again"}'::jsonb WHERE id=(SELECT max(id) FROM r7.audit_chain)`);
        const before = (await db.query('SELECT count(*)::int c FROM r7.audit_checkpoints')).rows[0].c;
        const refused = await as(admin, 'post', `${R7}/audit/checkpoint`);
        expect(refused.status).toBe(409);
        expect(refused.body.code).toBe('AUDIT_CHAIN_BROKEN');
        expect((await db.query('SELECT count(*)::int c FROM r7.audit_checkpoints')).rows[0].c).toBe(before);
      } finally {
        await db.query('ALTER TABLE r7.audit_chain ENABLE TRIGGER r7_audit_chain_no_update');
      }
    });

    it('answers 503 when no signing key is configured', async () => {
      const saved = process.env.R7_CHECKPOINT_PRIVATE_KEY_PEM; delete process.env.R7_CHECKPOINT_PRIVATE_KEY_PEM;
      try {
        jest.resetModules();
        const {createCheckpoint} = require('../src/r7/checkpoints.cjs');
        await expect(createCheckpoint(db, null)).rejects.toMatchObject({status: 503, code: 'CHECKPOINT_KEY_UNAVAILABLE'});
      } finally {
        process.env.R7_CHECKPOINT_PRIVATE_KEY_PEM = saved;
      }
    });
  });

  describe('staff ownership-dispute workflow', () => {
    const STAFF = '/api/v1/staff/ownership-disputes';
    async function dispute({claimant, existingDeviceId}) {
      const id = crypto.randomUUID();
      await db.query(`INSERT INTO device_ownership_disputes (id,"claimantUserId","existingDeviceId",identifier_type,status) VALUES ($1,$2,$3,'IMEI','OPEN')`, [id, claimant.id, existingDeviceId]);
      return id;
    }

    it('a staff member without the security department grant is refused, even though they are staff', async () => {
      const noGrant = await createUser({role: 'STAFF', departments: ['storage']});
      const res = await as(noGrant, 'get', STAFF);
      expect([res.status, res.body.code]).toEqual([403, 'DEPARTMENT_PERMISSION_REQUIRED']);
    });

    it('is staff-only, masks accounts, and moves OPEN -> REVIEW -> RESOLVED with a written reason and an audit trail', async () => {
      const staff = await createUser({role: 'STAFF'}); const plain = await createUser();
      const owner = await createUser(); const claimant = await createUser();
      const deviceId = await createDevice(owner.id);
      const id = await dispute({claimant, existingDeviceId: deviceId});

      expect((await as(plain, 'get', STAFF)).status).toBe(403);
      expect((await as(plain, 'post', `${STAFF}/${id}/start-review`)).status).toBe(403);

      const list = await as(staff, 'get', `${STAFF}?status=OPEN`);
      expect(list.status).toBe(200);
      const row = list.body.disputes.find((d) => d.id === id);
      expect(row).toMatchObject({status: 'OPEN', identifierType: 'IMEI', existingDeviceId: deviceId});
      expect(JSON.stringify(list.body)).not.toContain(claimant.email);
      expect(JSON.stringify(list.body)).not.toContain(owner.email);
      expect(row.claimant).toMatch(/^p\*\*\*@example\.com$/);
      expect((await as(staff, 'get', `${STAFF}?status=BOGUS`)).status).toBe(400);

      expect((await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'RESOLVED', resolution: 'done'})).status).toBe(409); // must be in review first
      const started = await as(staff, 'post', `${STAFF}/${id}/start-review`);
      expect(started.body).toMatchObject({id, status: 'REVIEW'});
      expect((await as(staff, 'post', `${STAFF}/${id}/start-review`)).status).toBe(409);
      expect((await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'RESOLVED'})).status).toBe(400);
      expect((await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'MAYBE', resolution: 'because'})).status).toBe(400);
      const transfer = await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'RESOLVED', resolution: 'because', newOwnerId: 'x'});
      expect(transfer.status).toBe(400);
      expect(transfer.body.code).toBe('OWNERSHIP_TRANSFER_NOT_ALLOWED');
      const done = await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'REJECTED', resolution: 'Claimant could not show proof of purchase.'});
      expect(done.body).toMatchObject({id, status: 'REJECTED'});
      expect((await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'RESOLVED', resolution: 'changed my mind'})).status).toBe(409); // terminal

      const detail = await as(staff, 'get', `${STAFF}/${id}`);
      expect(detail.body).toMatchObject({status: 'REJECTED', resolution: 'Claimant could not show proof of purchase.', reviewedBy: staff.id});
      expect(detail.body.trail.map((t) => t.action)).toEqual(['OWNERSHIP_DISPUTE_REVIEW_STARTED', 'OWNERSHIP_DISPUTE_RESOLVED']);
      const chain = (await db.query(`SELECT event_type FROM r7.audit_chain WHERE object_id=$1 ORDER BY id`, [id])).rows.map((r) => r.event_type);
      expect(chain).toEqual(['OWNERSHIP_DISPUTE_REVIEW_STARTED', 'OWNERSHIP_DISPUTE_RESOLVED']);
      expect((await as(staff, 'get', `${STAFF}/${crypto.randomUUID()}`)).status).toBe(404);
    });

    it('a staff member cannot review a dispute they are a party to', async () => {
      const staff = await createUser({role: 'STAFF'}); const owner = await createUser();
      const asClaimant = await dispute({claimant: staff, existingDeviceId: await createDevice(owner.id)});
      expect((await as(staff, 'post', `${STAFF}/${asClaimant}/start-review`)).status).toBe(403);
      const asOwner = await dispute({claimant: owner, existingDeviceId: await createDevice(staff.id)});
      const res = await as(staff, 'post', `${STAFF}/${asOwner}/start-review`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CONFLICT_OF_INTEREST');
      expect((await db.query(`SELECT status FROM device_ownership_disputes WHERE id=$1`, [asOwner])).rows[0].status).toBe('OPEN');
    });

    it('while a dispute is OPEN or in REVIEW the R7 gateway refuses commands on the device; resolving it lifts the freeze', async () => {
      const staff = await createUser({role: 'STAFF'}); const owner = await createUser(); const claimant = await createUser();
      const deviceId = await createDevice(owner.id); await enrollAndroid(owner, deviceId);
      const queue = () => as(owner, 'post', `${R7}/devices/${deviceId}/commands`).set('Idempotency-Key', crypto.randomUUID()).send({action: 'REQUEST_LOCATION'});
      expect((await queue()).status).toBe(202);
      const id = await dispute({claimant, existingDeviceId: deviceId});
      expect((await queue()).body.code).toBe('OWNERSHIP_DISPUTED');
      await as(staff, 'post', `${STAFF}/${id}/start-review`);
      expect((await queue()).body.code).toBe('OWNERSHIP_DISPUTED');
      await as(staff, 'post', `${STAFF}/${id}/resolve`).send({outcome: 'RESOLVED', resolution: 'Owner confirmed with proof of purchase.'});
      expect((await queue()).status).toBe(202);
    });
  });

  describe('every location-reporting route honours R6 device signatures', () => {
    const base = '/api/v1';
    const here = {lat: 37.7749, lng: -122.4194, accuracy: 12};
    // route, body builder
    const routes = (deviceId) => [
      ['mobile location', `${base}/mobile/location/heartbeat`, {deviceId, latitude: here.lat, longitude: here.lng, accuracy: here.accuracy}],
      ['agent location', `${base}/device-agent/location-heartbeat`, {deviceId, ...here}],
      ['heartbeat GPS', `${base}/device-agent/heartbeat`, {deviceId, battery: 80, gps: here}],
      ['manual entry', `${base}/devices/locations`, {deviceId, ...here}],
      ['recovery report', `${base}/recovery/locations`, {deviceId, recoveryCaseId: 'none', ...here}],
    ];

    it('an enrolled device cannot be reported on with a bare session, on any route', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); await enrollAndroid(u, deviceId);
      for (const [name, path, body] of routes(deviceId)) {
        const res = await as(u, 'post', path).send(body);
        expect([name, res.status, res.body.code]).toEqual([name, 401, 'DEVICE_SIGNATURE_REQUIRED']);
      }
      expect((await db.query(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('a correctly signed report is accepted, lands in the shared table, and a replay of it is rejected', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const dev = await enrollAndroid(u, deviceId);
      const path = `${base}/mobile/location/heartbeat`;
      const body = {deviceId, latitude: here.lat, longitude: here.lng, accuracy: here.accuracy};
      const raw = JSON.stringify(body);
      const nonce = crypto.randomBytes(12).toString('hex'); const timestamp = Date.now();
      const signature = crypto.sign('sha256', Buffer.from(canonical({method: 'POST', target: path, deviceId, nonce, timestamp, body: Buffer.from(raw)})), dev.key.privateKey).toString('base64url');
      const send = () => as(u, 'post', path).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': deviceId, 'x-r6-signature': signature}).set('Content-Type', 'application/json').send(raw);
      expect((await send()).status).toBe(201);
      const replay = await send();
      expect(replay.status).toBe(409);
      expect(replay.body.code).toBe('REPLAY_DETECTED');
      expect((await db.query(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1`, [deviceId])).rows[0].c).toBe(1);
    });

    it('an invalid signature, or a signature over a different body, is rejected', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id); const dev = await enrollAndroid(u, deviceId);
      const path = `${base}/device-agent/location-heartbeat`;
      const body = {deviceId, ...here};
      expect((await androidSigned(u, dev, 'POST', path, {body, tamper: true})).body.code).toBe('BAD_DEVICE_SIGNATURE');
      // a valid signature over one position cannot be reused to submit another
      const real = JSON.stringify(body); const other = JSON.stringify({deviceId, lat: 1, lng: 1});
      const nonce = crypto.randomBytes(12).toString('hex'); const timestamp = Date.now();
      const signature = crypto.sign('sha256', Buffer.from(canonical({method: 'POST', target: path, deviceId, nonce, timestamp, body: Buffer.from(real)})), dev.key.privateKey).toString('base64url');
      const swapped = await as(u, 'post', path).set({'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': deviceId, 'x-r6-signature': signature}).set('Content-Type', 'application/json').send(other);
      expect(swapped.status).toBe(403);
      expect((await db.query(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('another account\'s signature or key cannot report for this device', async () => {
      const owner = await createUser(); const other = await createUser();
      const deviceId = await createDevice(owner.id); await enrollAndroid(owner, deviceId);
      const otherDeviceId = await createDevice(other.id); const otherDev = await enrollAndroid(other, otherDeviceId);
      // the other account signs with its own (valid) key but names the owner's device
      const res = await androidSigned(other, {...otherDev, deviceId}, 'POST', `${base}/mobile/location/heartbeat`, {body: {deviceId, latitude: 1, longitude: 1}});
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect((await db.query(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1`, [deviceId])).rows[0].c).toBe(0);
    });

    it('with signing required, a revoked or never-enrolled device is rejected on every route', async () => {
      const previous = process.env.R6_AGENT_SIGNING;
      process.env.R6_AGENT_SIGNING = 'required';
      try {
        const u = await createUser(); const revokedId = await createDevice(u.id); const never = await createDevice(u.id);
        const dev = await enrollAndroid(u, revokedId);
        expect((await as(u, 'post', `${R6}/attestation/revoke`).send({deviceId: revokedId})).status).toBe(200);
        for (const [name, path, body] of routes(revokedId)) {
          const res = await androidSigned(u, dev, 'POST', path, {body}); // signed with the now-revoked key
          expect([name, res.status >= 400]).toEqual([name, true]);
        }
        for (const [name, path, body] of routes(never)) {
          const res = await as(u, 'post', path).send(body);
          expect([name, res.status, res.body.code]).toEqual([name, 403, 'DEVICE_NOT_ENROLLED']);
        }
        expect((await db.query(`SELECT count(*)::int c FROM device_locations WHERE "deviceId" = ANY($1)`, [[revokedId, never]])).rows[0].c).toBe(0);
      } finally {
        process.env.R6_AGENT_SIGNING = previous;
      }
    });
  });
});

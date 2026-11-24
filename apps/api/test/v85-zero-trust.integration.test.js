/**
 * v8.5: R7 zero-trust gateway on top of R6 attestation, over HTTP on a throwaway scratch database. Opt in with RUN_DB_TESTS=1.
 * Attestation evidence is synthetic (helpers/r6-fixtures.js); this proves trust provisioning, command policy, the signed leased
 * queue, risk/incident handling and the audit chain.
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
const R7 = '/api/v1/r7';

describeDb('v8.5 zero-trust gateway (real PostgreSQL)', () => {
  let scratch, app, db, signAccessToken;

  async function createUser({mfa = true, role = 'USER'} = {}) {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id, email, name, email_verified, role, plan, plan_id, subscription_status, max_devices, storage_limit_gb, card_on_file) VALUES ($1,$2,'T',TRUE,$3,'pro','pro','active',25,3,TRUE)`, [id, email, role]);
    const sid = crypto.randomUUID();
    // mfa: the last step-up was an MFA verification; otherwise it was a password re-check.
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,$3,$4,$5,now(),$6)`, [sid, id, 'x', crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, path) => request(app)[method](path).set({Authorization: `Bearer ${u.token}`});
  const keyOf = () => crypto.randomUUID();

  async function enroll(u, deviceId) {
    const ch = await as(u, 'post', '/api/v1/device-agent/attestation/challenge').send({deviceId});
    const key = fx.ec();
    const built = fx.androidChain({challenge: ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: key});
    process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
    const res = await as(u, 'post', '/api/v1/device-agent/attestation/enroll').send({platform: 'android', deviceId, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
    expect({status: res.status, body: res.body}).toMatchObject({status: 201});
    return {deviceId, key, keyId: res.body.keyId};
  }

  // A fully set-up owner + enrolled (R6-verified) phone.
  async function owner(opts) {
    const u = await createUser(opts);
    const deviceId = await createDevice(u.id);
    return {u, deviceId, dev: await enroll(u, deviceId)};
  }

  // Device-signed request (R6): exact bytes, exact target.
  function signed(u, dev, method, target, body, over = {}) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const nonce = over.nonce || crypto.randomBytes(12).toString('hex');
    const timestamp = Date.now();
    const deviceId = over.deviceId || dev.deviceId;
    const message = canonical({method, target, deviceId, nonce, timestamp, body: Buffer.from(raw)});
    const signature = crypto.sign('sha256', Buffer.from(message), (over.key || dev.key).privateKey).toString('base64url');
    const headers = {'x-r6-key-id': dev.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': deviceId, 'x-r6-signature': signature};
    return () => {
      let req = as(u, method.toLowerCase(), target).set(headers);
      if (body !== undefined) req = req.set('Content-Type', 'application/json').send(raw);
      return req;
    };
  }
  const queue = (u, deviceId, action, payload, key = keyOf(), extra = {}) => {
    let req = as(u, 'post', `${R7}/devices/${deviceId}/commands`).set('Idempotency-Key', key);
    if (extra.currentDevice) req = req.set('x-current-device-id', extra.currentDevice);
    return req.send({action, payload});
  };
  const pull = (u, dev, over) => signed(u, dev, 'POST', `${R7}/agent/commands/pull`, undefined, over)();
  const ack = (u, dev, id, body, over) => signed(u, dev, 'POST', `${R7}/agent/commands/${id}/ack`, body, over)();
  const receipt = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const trust = async (deviceId) => (await db.query('SELECT * FROM r7.device_trust WHERE device_id=$1', [deviceId])).rows[0];
  const audits = async (type) => (await db.query('SELECT * FROM r7.audit_chain WHERE event_type=$1', [type])).rows;

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v85_zero_trust_test');
    Object.assign(process.env, {
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v85-zero-trust', COMMAND_SIGNING_SECRET: 'c'.repeat(40),
      RECOVERY_BACKUPS_S3_BUCKET: 'test-bucket', AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', AWS_SECRET_ACCESS_KEY: 'test-secret-test-secret-test-secret-12',
      R6_ANDROID_APP_ID: PKG, R6_ANDROID_CERT_DIGESTS: DIGEST, R6_AGENT_SIGNING: 'enrolled', R7_RATE_LIMIT_MAX: '100000',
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
    await require('../src/lib/device-conflicts').ensureDeviceConflictSchema(db);
    expect((await db.query(`SELECT to_regclass('r7.device_trust') t`)).rows[0].t).toBeTruthy(); // the repo migration created the R7 schema
    app = require('../src/index').buildApp();
  }, 180000);

  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  describe('trust is provisioned only by verified R6 enrollment', () => {
    it('enrolling a hardware-attested key makes the device verified, and the event is in the audit chain', async () => {
      const {u, deviceId, dev} = await owner();
      const t = await trust(deviceId);
      expect(t).toMatchObject({state: 'verified', owner_id: u.id, r6_key_id: dev.keyId, risk_score: 0});
      expect((await audits('DEVICE_TRUST_VERIFIED')).some(a => a.object_id === deviceId)).toBe(true);
      expect((await as(u, 'get', `${R7}/devices/${deviceId}/trust`)).body).toMatchObject({state: 'verified', risk_score: 0});
    });

    it('an unenrolled device has no trust, and there is no public way to create it', async () => {
      const u = await createUser(); const deviceId = await createDevice(u.id);
      expect(await trust(deviceId)).toBeUndefined();
      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(403);
      expect((await as(u, 'get', `${R7}/devices/${deviceId}/trust`)).status).toBe(404);
      expect((await as(u, 'put', `${R7}/devices/${deviceId}/trust`).send({state: 'verified'})).status).toBe(404);
    });

    it('revoking the key revokes trust and stops commands and queue access', async () => {
      const {u, deviceId, dev} = await owner();
      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(202);
      expect((await as(u, 'post', '/api/v1/device-agent/attestation/revoke').send({deviceId})).body.revoked).toBe(1);
      expect((await trust(deviceId)).state).toBe('revoked');
      const denied = await queue(u, deviceId, 'REQUEST_LOCATION');
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('ATTESTATION_REQUIRED');
      expect((await pull(u, dev)).status).toBe(403); // the revoked key can no longer reach the queue
      expect((await audits('DEVICE_TRUST_REVOKED')).some(a => a.object_id === deviceId)).toBe(true);
    });
  });

  describe('owner commands', () => {
    it('applies the policy: MFA for sensitive actions, owner only, same-device restriction, payload whitelist, bad keys', async () => {
      const {u, deviceId} = await owner();
      const pwdOnly = await createUser({mfa: false});
      const pwdDevice = await createDevice(pwdOnly.id); await enroll(pwdOnly, pwdDevice);
      const other = await createUser();

      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(202);
      expect((await queue(u, deviceId, 'LOCK_DEVICE')).status).toBe(202); // MFA step-up present
      const lostMode = await queue(u, deviceId, 'ENABLE_LOST_MODE', {message: 'Please call', callbackNumber: '+15550100'});
      expect(lostMode.status).toBe(202);

      const noMfa = await queue(pwdOnly, pwdDevice, 'LOCK_DEVICE');
      expect(noMfa.body.code).toBe('MFA_STEP_UP_REQUIRED');
      expect((await queue(pwdOnly, pwdDevice, 'REQUEST_LOCATION')).status).toBe(202); // location needs no MFA

      const cross = await queue(other, deviceId, 'REQUEST_LOCATION');
      expect(cross.status).toBe(403);
      expect(cross.body.code).toBe('OWNER_REQUIRED');

      expect((await queue(u, deviceId, 'LOCK_DEVICE', undefined, keyOf(), {currentDevice: deviceId})).body.code).toBe('SAME_DEVICE_RESTRICTED');
      expect((await queue(u, deviceId, 'WIPE_DEVICE')).body.code).toBe('ACTION_UNSUPPORTED');
      expect((await queue(u, deviceId, 'ENABLE_LOST_MODE', {evil: 'x'})).status).toBe(400);
      expect((await queue(u, deviceId, 'REQUEST_LOCATION', undefined, 'short')).status).toBe(400);
      expect((await as(u, 'post', `${R7}/devices/${deviceId}/commands`).send({action: 'REQUEST_LOCATION'})).status).toBe(400); // no idempotency key

      // refusals are evidence too
      const denials = await audits('COMMAND_DENIED');
      expect(denials.map(d => d.details.code)).toEqual(expect.arrayContaining(['MFA_STEP_UP_REQUIRED', 'OWNER_REQUIRED', 'SAME_DEVICE_RESTRICTED']));
    });

    it('idempotency: a replay returns the same command; the same key for a different request is a conflict', async () => {
      const {u, deviceId} = await owner();
      const key = keyOf();
      const a = await queue(u, deviceId, 'ENABLE_LOST_MODE', {message: 'hi'}, key);
      const b = await queue(u, deviceId, 'ENABLE_LOST_MODE', {message: 'hi'}, key);
      expect(b.body.id).toBe(a.body.id);
      expect((await db.query('SELECT count(*)::int c FROM r7.commands WHERE device_id=$1', [deviceId])).rows[0].c).toBe(1);
      expect((await queue(u, deviceId, 'ENABLE_LOST_MODE', {message: 'different'}, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
      expect((await queue(u, deviceId, 'LOCK_DEVICE', undefined, key)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('caps the number of commands waiting for one device', async () => {
      const {u, deviceId} = await owner();
      for (let i = 0; i < 10; i += 1) expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(202);
      const full = await queue(u, deviceId, 'REQUEST_LOCATION');
      expect(full.status).toBe(429);
      expect(full.body.code).toBe('QUEUE_FULL');
    });

    it('an open ownership dispute freezes remote commands on the device', async () => {
      const {u, deviceId} = await owner();
      await db.query(`INSERT INTO device_ownership_disputes (id,"claimantUserId","existingDeviceId",identifier_type,status) VALUES ($1,$2,$3,'IMEI','OPEN')`, [crypto.randomUUID(), crypto.randomUUID(), deviceId]);
      const res = await queue(u, deviceId, 'REQUEST_LOCATION');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('OWNERSHIP_DISPUTED');
    });

    it('trust goes stale when the device is silent and is refreshed by a verified signed request', async () => {
      const {u, deviceId, dev} = await owner();
      await db.query(`UPDATE r7.device_trust SET attested_at=now()-interval '3 days', last_verified_at=now()-interval '2 days' WHERE device_id=$1`, [deviceId]);
      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).body.code).toBe('ATTESTATION_STALE');
      expect((await pull(u, dev)).status).toBe(200); // proves key possession
      for (let i = 0; i < 20 && (await trust(deviceId)).last_verified_at < new Date(Date.now() - 60000); i += 1) await new Promise(r => setTimeout(r, 100));
      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(202);
    });
  });

  describe('signed, leased device queue', () => {
    it('delivers commands to the right device once, honours leases and expiry, and records a receipt', async () => {
      const {u, deviceId, dev} = await owner();
      const loc = (await queue(u, deviceId, 'REQUEST_LOCATION')).body.id;
      const lost = (await queue(u, deviceId, 'ENABLE_LOST_MODE', {message: 'Call me'})).body.id;

      const first = await pull(u, dev);
      expect(first.status).toBe(200);
      expect(first.body.commands.map(c => c.id)).toEqual([loc, lost]);
      expect(first.body.commands[1].payload).toEqual({message: 'Call me'});
      expect((await pull(u, dev)).body.commands).toEqual([]); // leased: not handed out twice

      // a crashed agent: the lease lapses and the command is offered again
      await db.query(`UPDATE r7.commands SET lease_until=now()-interval '1 second' WHERE id=$1`, [loc]);
      expect((await pull(u, dev)).body.commands.map(c => c.id)).toEqual([loc]);

      const ok = await ack(u, dev, loc, {receiptHash: receipt('loc'), outcome: 'executed', resultCode: 'OK'});
      expect(ok.body.status).toBe('acknowledged');
      expect((await ack(u, dev, loc, {receiptHash: receipt('loc')})).body.status).toBe('acknowledged'); // idempotent
      expect((await ack(u, dev, loc, {receiptHash: receipt('other')})).body.code).toBe('RECEIPT_CONFLICT');
      const failed = await ack(u, dev, lost, {receiptHash: receipt('lost'), outcome: 'failed', resultCode: 'DEVICE_OWNER_REQUIRED'});
      expect(failed.body.status).toBe('failed');
      expect((await db.query('SELECT result_code, state FROM r7.commands WHERE id=$1', [lost])).rows[0]).toEqual({result_code: 'DEVICE_OWNER_REQUIRED', state: 'failed'});
      expect((await db.query('SELECT count(*)::int c FROM r7.command_receipts WHERE device_id=$1', [deviceId])).rows[0].c).toBe(2);
      expect((await audits('COMMAND_ACKNOWLEDGED')).some(a => a.object_id === loc)).toBe(true);

      // expired commands are never delivered
      const stale = (await queue(u, deviceId, 'REQUEST_LOCATION')).body.id;
      await db.query(`UPDATE r7.commands SET expires_at=now()-interval '1 second' WHERE id=$1`, [stale]);
      expect((await pull(u, dev)).body.commands).toEqual([]);
      expect((await db.query('SELECT state FROM r7.commands WHERE id=$1', [stale])).rows[0].state).toBe('expired');
      expect((await ack(u, dev, stale, {receiptHash: receipt('s')})).status).toBe(409);
    });

    it('rejects unsigned, wrongly signed, replayed and cross-device requests; one phone cannot touch another\'s commands', async () => {
      const a = await owner(); const b = await owner();
      const cmdA = (await queue(a.u, a.deviceId, 'REQUEST_LOCATION')).body.id;

      expect((await as(a.u, 'post', `${R7}/agent/commands/pull`)).status).toBe(401); // session alone is not enough
      expect((await pull(a.u, a.dev, {key: b.dev.key})).status).toBe(403); // signed with another phone's key
      const replayNonce = 'fixed-nonce-r7';
      expect((await pull(a.u, a.dev, {nonce: replayNonce})).status).toBe(200);
      expect((await pull(a.u, a.dev, {nonce: replayNonce})).status).toBe(409);

      // B signs correctly for itself but names A's command
      expect((await ack(b.u, b.dev, cmdA, {receiptHash: receipt('x')})).status).toBe(404);
      // B's owner cannot sign as A's device
      expect((await pull(b.u, a.dev)).status).toBe(403);
      // A's own pull leased it; nothing B did acknowledged it or recorded a receipt.
      expect((await db.query('SELECT state FROM r7.commands WHERE id=$1', [cmdA])).rows[0].state).toBe('leased');
      expect((await db.query('SELECT count(*)::int c FROM r7.command_receipts WHERE command_id=$1', [cmdA])).rows[0].c).toBe(0);
    });
  });

  describe('risk, incidents and evidence', () => {
    it('device reports are filtered and cannot clear risk; server-seen replays escalate to an incident that blocks sensitive commands', async () => {
      const {u, deviceId, dev} = await owner();
      const report = (signals) => signed(u, dev, 'POST', `${R7}/agent/risk-events`, {signals})();

      const first = await report({rootReported: true, agentReplay: true, keyRevoked: true}); // server-only facts are ignored
      expect(first.status).toBe(202);
      expect(first.body.score).toBe(30);
      expect((await report({})).body.score).toBe(30); // "nothing to report" does not reset it
      expect((await report('nope')).status).toBe(400);
      expect((await queue(u, deviceId, 'LOCK_DEVICE')).status).toBe(202); // 30 < review threshold

      // two replays of one signed request: the server (not the device) raises the risk
      const nonce = 'replay-nonce-r7';
      expect((await pull(u, dev, {nonce})).status).toBe(200);
      expect((await pull(u, dev, {nonce})).status).toBe(409);
      expect((await pull(u, dev, {nonce})).status).toBe(409);
      for (let i = 0; i < 50 && (await trust(deviceId)).risk_score < 80; i += 1) await new Promise(r => setTimeout(r, 100));
      expect((await trust(deviceId)).risk_score).toBeGreaterThanOrEqual(80);

      const blocked = await queue(u, deviceId, 'LOCK_DEVICE');
      expect(blocked.body.code).toBe('HIGH_RISK_REVIEW');
      expect((await queue(u, deviceId, 'REQUEST_LOCATION')).status).toBe(202); // finding the phone stays possible

      const incidents = (await as(u, 'get', `${R7}/incidents`)).body.incidents;
      expect(incidents).toHaveLength(1);
      expect(incidents[0]).toMatchObject({device_id: deviceId, category: 'DEVICE_RISK', status: 'open'});
      const alerts = (await as(u, 'get', `${R7}/alerts`)).body.alerts;
      expect(alerts.length).toBe(1);
      expect((await db.query(`SELECT count(*)::int c FROM r7.incidents WHERE device_id=$1`, [deviceId])).rows[0].c).toBe(1); // one open incident, not one per event

      // evidence metadata on the incident
      const evidence = {objectRef: 'vault:incidents/photo-1', sha256: receipt('photo'), classification: 'evidence', retentionDays: 365};
      expect((await as(u, 'post', `${R7}/incidents/${incidents[0].id}/evidence`).send(evidence)).status).toBe(201);
      expect((await as(u, 'post', `${R7}/incidents/${incidents[0].id}/evidence`).send({...evidence, objectRef: 'https://evil.example/x'})).status).toBe(400);
      expect((await as(u, 'post', `${R7}/incidents/${incidents[0].id}/evidence`).send({...evidence, sha256: 'abc'})).status).toBe(400);
      const stranger = await createUser();
      expect((await as(stranger, 'post', `${R7}/incidents/${incidents[0].id}/evidence`).send(evidence)).status).toBe(404);
      expect((await as(stranger, 'post', `${R7}/incidents/${incidents[0].id}/resolve`)).status).toBe(404);

      expect((await as(u, 'post', `${R7}/incidents/${incidents[0].id}/resolve`)).body.resolved).toBe(true);
      expect((await as(u, 'get', `${R7}/alerts`)).body.alerts[0].status).toBe('closed');
    });
  });

  describe('tamper-evident audit chain', () => {
    it('verifies for staff, refuses others, resists edits and deletes, and detects tampering that bypasses the trigger', async () => {
      const admin = await createUser({role: 'ADMIN'});
      const plain = await createUser();
      const ok = await as(admin, 'get', `${R7}/audit/verify`);
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ok: true});
      expect(ok.body.count).toBeGreaterThan(5);
      expect((await as(plain, 'get', `${R7}/audit/verify`)).status).toBe(403);

      // the database refuses edits, deletes and truncation
      await expect(db.query(`UPDATE r7.audit_chain SET details='{}'::jsonb WHERE id=(SELECT min(id) FROM r7.audit_chain)`)).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM r7.audit_chain WHERE id=(SELECT max(id) FROM r7.audit_chain)`)).rejects.toThrow(/append-only/);
      await expect(db.query('TRUNCATE r7.audit_chain')).rejects.toThrow(/append-only/);

      // a privileged rewrite (trigger disabled) is still caught by the hash chain
      await db.query('ALTER TABLE r7.audit_chain DISABLE TRIGGER r7_audit_chain_no_update');
      try {
        await db.query(`UPDATE r7.audit_chain SET details='{"forged":true}'::jsonb WHERE id=(SELECT min(id) FROM r7.audit_chain)`);
        const broken = await as(admin, 'get', `${R7}/audit/verify`);
        expect(broken.body.ok).toBe(false);
        expect(broken.body.reason).toMatch(/does not match its hash/);
      } finally {
        await db.query('ALTER TABLE r7.audit_chain ENABLE TRIGGER r7_audit_chain_no_update');
      }
    });
  });
});

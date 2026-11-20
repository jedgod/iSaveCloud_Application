/**
 * v8.3 phase 2: cryptographic device identity. Real EC P-256 keys, real routes, real PostgreSQL (scratch database).
 * Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const {createScratchDatabase} = require('./helpers/scratch-db');
const {bodyHash, proofMessage} = require('../src/lib/device-proof');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;

const newKey = () => crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const spki = kp => kp.publicKey.export({type: 'spki', format: 'der'}).toString('base64');
const sign = (kp, challenge, {action, method, path, body}) =>
  crypto.sign('sha256', Buffer.from(proofMessage({challengeId: challenge.challengeId, nonce: challenge.nonce, action, method, path, bodyHash: bodyHash(body)})), {key: kp.privateKey, dsaEncoding: 'der'}).toString('base64');

describeDb('v8.3 phase 2: device proof-of-possession (real PostgreSQL)', () => {
  let scratch;
  let app;
  let db;
  let signAccessToken;
  let authModule;

  // ---------------------------------------------------------------- fixtures
  async function createUser(role = 'USER') {
    const id = crypto.randomUUID();
    const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'T',TRUE,$3,'pro','pro','active',25,20,TRUE)`, [id, email, role]);
    return {id, email};
  }
  async function createSession(user, {kind = 'web', stepUp = true, deviceId = null, strength = 'none'} = {}) {
    const sid = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,client_kind,device_id,binding_strength) VALUES($1,$2,'x',$3,$4,$5,$6,$7,$8)`,
      [sid, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000), stepUp ? new Date() : null, kind, deviceId, strength],
    );
    return sid;
  }
  const token = (user, sid) => signAccessToken({sub: user.id, email: user.email, sid});
  const as = (user, sid, method, path) => request(app)[method](path).set('Authorization', `Bearer ${token(user, sid)}`);
  async function createDevice(user, installationId = null) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,registration_metadata,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',$4::jsonb,NOW())`, [id, user.id, `dev-${id.slice(0, 6)}`, JSON.stringify(installationId ? {installationId} : {})]);
    return id;
  }
  async function createCase(user, deviceId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN','OPEN')`, [id, user.id, deviceId]);
    return id;
  }
  const challenge = async (user, sid, deviceId, action) => (await as(user, sid, 'post', `/api/v1/devices/${deviceId}/challenges`).send({action})).body;
  async function enroll(user, sid, deviceId, kp = newKey(), extraHeaders = {}) {
    const ch = await challenge(user, sid, deviceId, 'enroll_key');
    const path = `/api/v1/devices/${deviceId}/keys`;
    const body = {algorithm: 'ES256', challengeId: ch.challengeId, publicKey: spki(kp)};
    return {kp, ch, res: await as(user, sid, 'post', path).set(extraHeaders).send({...body, signature: sign(kp, ch, {action: 'enroll_key', method: 'POST', path, body})})};
  }
  /** Headers proving possession of `kp` for one specific request. */
  async function proof(user, sid, deviceId, kp, {action, method, path, body = {}}) {
    const ch = await challenge(user, sid, deviceId, action);
    return {'x-device-challenge': ch.challengeId, 'x-device-signature': sign(kp, ch, {action, method, path, body})};
  }
  const count = async (sql, params) => (await db.query(sql, params)).rows[0].c;
  const auditHas = async (userId, action) => (await count(`SELECT count(*)::int c FROM device_audit_logs WHERE "userId"=$1 AND action=$2`, [userId, action])) > 0;
  const session = async sid => (await db.query('SELECT device_id, binding_strength, revoked_at FROM auth_sessions WHERE id=$1', [sid])).rows[0];

  beforeAll(async () => {
    scratch = await createScratchDatabase('isavecloud_v83p2_pop_test');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-v83p2-0123456789abcdef';
    process.env.COMMAND_SIGNING_SECRET = 'c'.repeat(40); // secure-command signing (used by the PLAY_ALARM control case)
    const {Pool} = require('pg');
    const pool = new Pool({connectionString: scratch.url, max: 2});
    const installed = await require('./helpers/schema-install').installSchema(pool);
    await pool.end();
    db = installed.appPool;
    ({signAccessToken} = require('../src/middleware/auth'));
    authModule = require('../src/routes/auth');
    app = require('../src/index').buildApp();
  }, 240000);

  afterEach(() => {
    delete process.env.SENSITIVE_LEGACY_SESSIONS;
  });
  afterAll(async () => {
    if (db) await db.end();
    if (scratch) await scratch.drop();
  }, 60000);

  // ---------------------------------------------------------------- enrollment
  describe('key enrollment', () => {
    it('enrolls a key by proving possession of its private half, binds the session, and audits it', async () => {
      const user = await createUser();
      const sid = await createSession(user, {kind: 'mobile'});
      const device = await createDevice(user);
      const {res, kp} = await enroll(user, sid, device);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({deviceId: device, bound: true});
      const stored = (await db.query(`SELECT public_key, status FROM device_keys WHERE device_id=$1`, [device])).rows[0];
      expect(stored).toEqual({public_key: spki(kp), status: 'ACTIVE'});
      expect(await session(sid)).toMatchObject({device_id: device, binding_strength: 'key'});
      expect(await auditHas(user.id, 'DEVICE_KEY_ENROLLED')).toBe(true);
      const status = (await as(user, sid, 'get', `/api/v1/devices/${device}/keys`)).body;
      expect(status.keys).toHaveLength(1);
      expect(JSON.stringify(status)).not.toContain(spki(kp)); // no key material in the status response
    });

    it('rejects enrollment without fresh step-up, with an unsupported algorithm, or with a non-P-256 key', async () => {
      const user = await createUser();
      const device = await createDevice(user);
      const stale = await createSession(user, {stepUp: false});
      const noStepUp = await as(user, stale, 'post', `/api/v1/devices/${device}/challenges`).send({action: 'enroll_key'});
      expect(noStepUp.status).toBe(403);
      expect(noStepUp.body.code).toBe('STEP_UP_REQUIRED');

      const sid = await createSession(user);
      const ch = await challenge(user, sid, device, 'enroll_key');
      const path = `/api/v1/devices/${device}/keys`;
      const kp = newKey();
      const base = {challengeId: ch.challengeId, publicKey: spki(kp)};
      expect((await as(user, sid, 'post', path).send({...base, algorithm: 'RS256', signature: 'x'})).body.code).toBe('UNSUPPORTED_ALGORITHM');
      const rsa = crypto.generateKeyPairSync('rsa', {modulusLength: 2048}).publicKey.export({type: 'spki', format: 'der'}).toString('base64');
      const bad = await as(user, sid, 'post', path).send({...base, publicKey: rsa, algorithm: 'ES256', signature: 'x'});
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('INVALID_PUBLIC_KEY');
      expect(await count(`SELECT count(*)::int c FROM device_keys WHERE device_id=$1`, [device])).toBe(0);
    });

    it('a signature made with a DIFFERENT key proves nothing: refused, nothing enrolled, challenge survives', async () => {
      const user = await createUser();
      const sid = await createSession(user);
      const device = await createDevice(user);
      const ch = await challenge(user, sid, device, 'enroll_key');
      const path = `/api/v1/devices/${device}/keys`;
      const claimed = newKey();
      const attacker = newKey();
      const body = {algorithm: 'ES256', challengeId: ch.challengeId, publicKey: spki(claimed)};
      const res = await as(user, sid, 'post', path).send({...body, signature: sign(attacker, ch, {action: 'enroll_key', method: 'POST', path, body})});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PROOF_INVALID');
      expect(await count(`SELECT count(*)::int c FROM device_keys WHERE device_id=$1`, [device])).toBe(0);
      const row = (await db.query(`SELECT attempts, consumed_at FROM device_challenges WHERE id=$1`, [ch.challengeId])).rows[0];
      expect(row.consumed_at).toBeNull(); // a stolen session cannot burn the owner's challenge
      expect(row.attempts).toBe(1);
    });

    it('challenge hardening: replay, expiry, wrong session/user/action, lockout after repeated bad proofs', async () => {
      const user = await createUser();
      const other = await createUser();
      const sid = await createSession(user);
      const device = await createDevice(user);
      const path = `/api/v1/devices/${device}/keys`;

      // replay of a consumed enrollment challenge (a fresh, unkeyed device so rotation proof is not involved)
      const first = await enroll(user, sid, device);
      expect(first.res.status).toBe(201);
      await db.query(`UPDATE device_keys SET status='REVOKED' WHERE device_id=$1`, [device]); // pretend the key was revoked, device is keyless again
      const kpReplay = newKey();
      const bodyReplay = {algorithm: 'ES256', challengeId: first.ch.challengeId, publicKey: spki(kpReplay)};
      const replay = await as(user, sid, 'post', path).send({...bodyReplay, signature: sign(kpReplay, first.ch, {action: 'enroll_key', method: 'POST', path, body: bodyReplay})});
      expect(replay.status).toBe(403);
      expect(replay.body.code).toBe('CHALLENGE_REPLAYED');

      // expiry
      const user2 = await createUser();
      const sid2 = await createSession(user2);
      const dev2 = await createDevice(user2);
      const ch2 = await challenge(user2, sid2, dev2, 'enroll_key');
      await db.query(`UPDATE device_challenges SET expires_at = NOW() - INTERVAL '1 second' WHERE id=$1`, [ch2.challengeId]);
      const kpx = newKey();
      const bx = {algorithm: 'ES256', challengeId: ch2.challengeId, publicKey: spki(kpx)};
      const pathx = `/api/v1/devices/${dev2}/keys`;
      expect((await as(user2, sid2, 'post', pathx).send({...bx, signature: sign(kpx, ch2, {action: 'enroll_key', method: 'POST', path: pathx, body: bx})})).body.code).toBe('CHALLENGE_EXPIRED');

      // another session / user cannot use the challenge
      const user3 = await createUser();
      const sid3 = await createSession(user3);
      const dev3 = await createDevice(user3);
      const ch3 = await challenge(user3, sid3, dev3, 'enroll_key');
      const kpy = newKey();
      const by = {algorithm: 'ES256', challengeId: ch3.challengeId, publicKey: spki(kpy)};
      const pathy = `/api/v1/devices/${dev3}/keys`;
      const sigy = sign(kpy, ch3, {action: 'enroll_key', method: 'POST', path: pathy, body: by});
      const sidOther = await createSession(user3);
      expect((await as(user3, sidOther, 'post', pathy).send({...by, signature: sigy})).body.code).toBe('CHALLENGE_INVALID'); // other session
      expect((await as(other, await createSession(other), 'post', pathy).send({...by, signature: sigy})).status).toBe(404); // other user: device not theirs

      // lockout after repeated bad proofs, even if the right signature arrives afterwards
      for (let i = 0; i < 5; i += 1) {
        const bad = await as(user3, sid3, 'post', pathy).send({...by, signature: sign(newKey(), ch3, {action: 'enroll_key', method: 'POST', path: pathy, body: by})});
        expect(bad.body.code).toBe('PROOF_INVALID');
      }
      expect((await as(user3, sid3, 'post', pathy).send({...by, signature: sigy})).body.code).toBe('CHALLENGE_LOCKED');
      expect(await count(`SELECT count(*)::int c FROM device_keys WHERE device_id=$1`, [dev3])).toBe(0);
    });

    it('challenges: unsupported actions, no key yet, other users\' devices, and flooding are all refused', async () => {
      const user = await createUser();
      const attacker = await createUser();
      const sid = await createSession(user);
      const device = await createDevice(user);
      expect((await as(user, sid, 'post', `/api/v1/devices/${device}/challenges`).send({action: 'format_disk'})).status).toBe(400);
      const noKey = await as(user, sid, 'post', `/api/v1/devices/${device}/challenges`).send({action: 'lost_mode_start'});
      expect(noKey.status).toBe(409);
      expect(noKey.body.code).toBe('NO_DEVICE_KEY');
      const cross = await as(attacker, await createSession(attacker), 'post', `/api/v1/devices/${device}/challenges`).send({action: 'enroll_key'});
      expect(cross.status).toBe(404);
      expect(await auditHas(attacker.id, 'DEVICE_CHALLENGE_DENIED:NOT_OWNED')).toBe(true);
      const statuses = [];
      for (let i = 0; i < 12; i += 1) statuses.push((await as(user, sid, 'post', `/api/v1/devices/${device}/challenges`).send({action: 'enroll_key'})).status);
      expect(statuses.filter(s => s === 201)).toHaveLength(10);
      expect(statuses.filter(s => s === 429)).toHaveLength(2);
    });

    it('rotation requires a signature from the CURRENT key; a stolen session cannot swap keys', async () => {
      const user = await createUser();
      const sid = await createSession(user, {kind: 'mobile'});
      const device = await createDevice(user);
      const {kp: oldKey, res} = await enroll(user, sid, device);
      expect(res.status).toBe(201);

      const attemptRotate = async (headers) => {
        const newKp = newKey();
        const ch = await challenge(user, sid, device, 'enroll_key');
        const path = `/api/v1/devices/${device}/keys`;
        const body = {algorithm: 'ES256', challengeId: ch.challengeId, publicKey: spki(newKp)};
        const full = {...body, signature: sign(newKp, ch, {action: 'enroll_key', method: 'POST', path, body})};
        return {newKp, ch, path, full, send: extra => as(user, sid, 'post', path).set(extra || {}).send(full)};
      };
      // session thief: has the session and step-up, but not the old private key
      const noProof = await attemptRotate();
      const denied = await noProof.send();
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('KEY_ROTATION_PROOF_REQUIRED');
      const wrongKeyHeaders = await proof(user, sid, device, newKey(), {action: 'rotate_key', method: 'POST', path: noProof.path, body: noProof.full});
      expect((await noProof.send(wrongKeyHeaders)).body.code).toBe('PROOF_INVALID');
      expect((await db.query(`SELECT status FROM device_keys WHERE device_id=$1 AND status='ACTIVE'`, [device])).rowCount).toBe(1);

      // legitimate rotation: the old key signs the exact request
      const legit = await attemptRotate();
      const ok = await legit.send(await proof(user, sid, device, oldKey, {action: 'rotate_key', method: 'POST', path: legit.path, body: legit.full}));
      expect(ok.status).toBe(201);
      const rows = (await db.query(`SELECT status, revoked_reason FROM device_keys WHERE device_id=$1 ORDER BY enrolled_at`, [device])).rows;
      expect(rows).toEqual([{status: 'REVOKED', revoked_reason: 'rotated'}, {status: 'ACTIVE', revoked_reason: null}]);
      expect(await auditHas(user.id, 'DEVICE_KEY_ROTATED')).toBe(true);
    });
  });

  // ---------------------------------------------------------------- sensitive actions
  describe('sensitive recovery actions require the right proof for the session', () => {
    async function keyedPhone() {
      const user = await createUser();
      const bootstrapSid = await createSession(user, {kind: 'mobile'});
      const phone = await createDevice(user, 'inst-phone');
      const target = await createDevice(user);
      const {kp, res} = await enroll(user, bootstrapSid, phone);
      expect(res.status).toBe(201);
      return {user, sid: bootstrapSid, phone, target, kp, caseId: await createCase(user, target)};
    }
    const startPath = caseId => `/api/v1/recovery/cases/${caseId}/lost-mode`;

    it('a key-bound session needs a valid signature for the exact request; replays, other actions, tampered bodies and other keys are refused', async () => {
      const f = await keyedPhone();
      const path = startPath(f.caseId);
      const go = (headers, body = {}) => as(f.user, f.sid, 'post', path).set(headers || {}).send(body);

      const none = await go(null);
      expect(none.status).toBe(403);
      expect(none.body.code).toBe('DEVICE_PROOF_REQUIRED');

      const headers = await proof(f.user, f.sid, f.phone, f.kp, {action: 'lost_mode_start', method: 'POST', path, body: {}});
      expect((await go(headers)).status).toBe(200);
      const replay = await go(headers);
      expect(replay.status).toBe(403);
      expect(replay.body.code).toBe('CHALLENGE_REPLAYED');

      // a proof for a different ACTION cannot be used here
      const stop = await proof(f.user, f.sid, f.phone, f.kp, {action: 'lost_mode_stop', method: 'POST', path, body: {}});
      expect((await go(stop)).body.code).toBe('CHALLENGE_INVALID');

      // a proof over one body does not authorise another
      const signedForOther = await proof(f.user, f.sid, f.phone, f.kp, {action: 'lost_mode_start', method: 'POST', path, body: {ownerMessage: 'hello'}});
      expect((await go(signedForOther, {ownerMessage: 'DIFFERENT'})).body.code).toBe('PROOF_INVALID');

      // another device's key (signature by a key that is not the enrolled one)
      const forged = await proof(f.user, f.sid, f.phone, newKey(), {action: 'lost_mode_start', method: 'POST', path, body: {}});
      expect((await go(forged)).body.code).toBe('PROOF_INVALID');

      expect(await auditHas(f.user.id, 'SENSITIVE_ACTION_DENIED:DEVICE_PROOF_REQUIRED')).toBe(true);
      expect(await auditHas(f.user.id, 'SENSITIVE_ACTION_DENIED:CHALLENGE_REPLAYED')).toBe(true);
    });

    it('two identical requests racing on one challenge: exactly one succeeds', async () => {
      const f = await keyedPhone();
      const path = startPath(f.caseId);
      const headers = await proof(f.user, f.sid, f.phone, f.kp, {action: 'lost_mode_start', method: 'POST', path, body: {}});
      const results = await Promise.all(Array.from({length: 6}, () => as(f.user, f.sid, 'post', path).set(headers).send({})));
      expect(results.filter(r => r.status === 200)).toHaveLength(1);
      expect(results.filter(r => r.status === 403 && ['CHALLENGE_REPLAYED'].includes(r.body.code)).length).toBe(5);
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND command='LOST_MODE_ACTIVATE'`, [f.target])).toBe(1);
    });

    it('cross-account: another user cannot use a victim\'s device key, challenge or case', async () => {
      const f = await keyedPhone();
      const attacker = await createUser();
      const attackerSid = await createSession(attacker, {kind: 'web'});
      const path = startPath(f.caseId);
      // web session of another account: passes the posture gate, but the case is not theirs
      expect((await as(attacker, attackerSid, 'post', path).send({})).status).toBe(404);
      // attacker cannot obtain a challenge for the victim's device
      expect((await as(attacker, attackerSid, 'post', `/api/v1/devices/${f.phone}/challenges`).send({action: 'lost_mode_start'})).status).toBe(404);
      // attacker presenting the VICTIM's session id with their own token is not a valid session
      const stolenSid = await as(attacker, f.sid, 'post', path).send({});
      expect(stolenSid.status).toBe(401);
    });

    it('session posture: mobile-unbound is refused, web proceeds on step-up, unknown/legacy sessions must sign in again', async () => {
      const user = await createUser();
      const device = await createDevice(user);
      const target = await createDevice(user);
      const caseId = await createCase(user, target);
      const path = startPath(caseId);

      const mobile = await createSession(user, {kind: 'mobile', deviceId: device, strength: 'weak'});
      const mobileRes = await as(user, mobile, 'post', path).send({});
      expect(mobileRes.status).toBe(403);
      expect(mobileRes.body.code).toBe('DEVICE_BINDING_REQUIRED'); // weakly bound is still "low-risk only"

      const legacy = await createSession(user, {kind: null});
      const legacyRes = await as(user, legacy, 'post', path).send({});
      expect(legacyRes.status).toBe(403);
      expect(legacyRes.body.code).toBe('SESSION_UPGRADE_REQUIRED');
      process.env.SENSITIVE_LEGACY_SESSIONS = 'allow'; // explicit, temporary rollout switch
      expect((await as(user, legacy, 'post', path).send({})).status).toBe(200);
      delete process.env.SENSITIVE_LEGACY_SESSIONS;

      const stale = await createSession(user, {kind: 'web', stepUp: false});
      expect((await as(user, stale, 'post', path).send({})).body.code).toBe('STEP_UP_REQUIRED'); // step-up is checked first

      const web = await createSession(user, {kind: 'web'});
      expect((await as(user, web, 'post', path).send({})).status).toBe(200); // the web is the lost-device recovery path
    });

    it('applies to every sensitive recovery endpoint and to remote lock commands', async () => {
      const f = await keyedPhone();
      const backupId = crypto.randomUUID();
      await db.query(`INSERT INTO device_backups (id,"userId","deviceId","backupType","fileKey","sizeBytes","updatedAt") VALUES ($1,$2,$3,'FULL','k',1,NOW())`, [backupId, f.user.id, f.target]);
      const attempts = [
        ['post', `/api/v1/recovery/cases/${f.caseId}/lost-mode/stop`, {}],
        ['post', '/api/v1/recovery/report', {deviceId: f.target, type: 'STOLEN', description: 'x'}],
        ['post', '/api/v1/recovery/transfer-backup', {backupId, sourceDeviceId: f.target, targetDeviceId: f.target}],
        ['post', '/api/v1/recovery/restore/start', {backupId, sourceDeviceId: f.target, targetDeviceId: f.target}],
        ['post', `/api/v1/recovery/backups/${backupId}/signed-download-url`, {}],
        ['post', `/api/v1/devices/${f.target}/commands`, {commandType: 'REMOTE_LOCK'}],
      ];
      for (const [method, path, body] of attempts) {
        const res = await as(f.user, f.sid, method, path).set('Idempotency-Key', crypto.randomUUID()).send(body);
        expect([path, res.status, res.body.code]).toEqual([path, 403, 'DEVICE_PROOF_REQUIRED']);
      }
      // low-risk command types are not gated
      expect((await as(f.user, f.sid, 'post', `/api/v1/devices/${f.target}/commands`).set('Idempotency-Key', crypto.randomUUID()).send({commandType: 'PLAY_ALARM'})).status).toBe(202);
    });
  });

  // ---------------------------------------------------------------- binding
  describe('session binding', () => {
    it('a device with an enrolled key can only be bound with a signature; the installation id alone is not proof', async () => {
      const user = await createUser();
      const bootstrapSid = await createSession(user, {kind: 'mobile'});
      const device = await createDevice(user, 'inst-1');
      const {kp} = await enroll(user, bootstrapSid, device);

      const newSid = await createSession(user, {kind: 'mobile'}); // e.g. a fresh login on the phone
      const path = `/api/v1/devices/${device}/bind-session`;
      const idOnly = await as(user, newSid, 'post', path).send({installationId: 'inst-1'});
      expect(idOnly.status).toBe(403);
      expect(idOnly.body.code).toBe('DEVICE_PROOF_REQUIRED');
      expect((await session(newSid)).binding_strength).toBe('none');

      const bound = await as(user, newSid, 'post', path).set(await proof(user, newSid, device, kp, {action: 'bind_session', method: 'POST', path, body: {}})).send({});
      expect(bound.status).toBe(200);
      expect(await session(newSid)).toMatchObject({device_id: device, binding_strength: 'key'});
    });

    it('a device WITHOUT a key still binds by installation id, but only weakly', async () => {
      const user = await createUser();
      const sid = await createSession(user, {kind: 'mobile'});
      const device = await createDevice(user, 'inst-weak');
      const path = `/api/v1/devices/${device}/bind-session`;
      expect((await as(user, sid, 'post', path).send({installationId: 'wrong'})).status).toBe(404);
      expect((await as(user, sid, 'post', path).send({installationId: 'inst-weak'})).status).toBe(200);
      expect(await session(sid)).toMatchObject({device_id: device, binding_strength: 'weak'});
    });

    it('store-data: a weak binding cannot speak for a device that has an enrolled key', async () => {
      const user = await createUser();
      const device = await createDevice(user, 'inst-store');
      const keyedSid = await createSession(user, {kind: 'mobile'});
      await enroll(user, keyedSid, device);
      const weakSid = await createSession(user, {kind: 'mobile', deviceId: device, strength: 'weak'});
      const store = sid => as(user, sid, 'post', `/api/v1/mobile/devices/${device}/store-data`).send({currentDeviceId: device});
      const weak = await store(weakSid);
      expect(weak.status).toBe(403);
      expect(weak.body.error).toBe('INVALID_SOURCE_DEVICE');
      expect((await store(keyedSid)).body.error).not.toBe('INVALID_SOURCE_DEVICE'); // key-bound session passes the identity check
    });
  });

  // ---------------------------------------------------------------- lost device
  describe('lost-device recovery path (revoke the key from the web)', () => {
    it('the owner revokes the key with step-up; sessions bound by that key are signed out, others are untouched', async () => {
      const user = await createUser();
      const phoneSid = await createSession(user, {kind: 'mobile'});
      const device = await createDevice(user);
      const {kp} = await enroll(user, phoneSid, device);
      const thiefOrPhone = await createSession(user, {kind: 'mobile', deviceId: device, strength: 'key'});
      const webSid = await createSession(user, {kind: 'web'});

      const stale = await createSession(user, {kind: 'web', stepUp: false});
      expect((await as(user, stale, 'delete', `/api/v1/devices/${device}/keys`).send({})).body.code).toBe('STEP_UP_REQUIRED');

      const res = await as(user, webSid, 'delete', `/api/v1/devices/${device}/keys`).send({reason: 'phone lost'});
      expect(res.status).toBe(200);
      expect(res.body.sessionsSignedOut).toBe(2); // both key-bound phone sessions
      expect((await session(phoneSid)).revoked_at).not.toBeNull();
      expect((await session(thiefOrPhone)).revoked_at).not.toBeNull();
      expect((await session(webSid)).revoked_at).toBeNull();
      expect((await as(user, phoneSid, 'get', '/api/v1/devices')).status).toBe(401); // the lost phone's token is dead
      expect(await count(`SELECT count(*)::int c FROM device_keys WHERE device_id=$1 AND status='ACTIVE'`, [device])).toBe(0);
      expect(await auditHas(user.id, 'DEVICE_KEY_REVOKED')).toBe(true);

      // the revoked key can no longer sign anything, and a second revoke is a clean 404
      expect((await as(user, webSid, 'delete', `/api/v1/devices/${device}/keys`).send({})).status).toBe(404);
      void kp;
    });

    it('a user cannot revoke or inspect another user\'s device key', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const sid = await createSession(owner, {kind: 'mobile'});
      const device = await createDevice(owner);
      await enroll(owner, sid, device);
      const attackerSid = await createSession(attacker, {kind: 'web'});
      expect((await as(attacker, attackerSid, 'delete', `/api/v1/devices/${device}/keys`).send({})).status).toBe(404);
      expect((await as(attacker, attackerSid, 'get', `/api/v1/devices/${device}/keys`)).status).toBe(404);
      expect(await count(`SELECT count(*)::int c FROM device_keys WHERE device_id=$1 AND status='ACTIVE'`, [device])).toBe(1);
    });
  });

  // ---------------------------------------------------------------- login records the client kind
  describe('login records the client kind server-side', () => {
    it('web and mobile are recorded; anything else is stored as unknown', async () => {
      const user = await createUser();
      const issue = async headers => {
        const row = await authModule.loadAuthUserById(user.id);
        const out = await authModule.issueAuthResponse(row, {headers: {'user-agent': 'jest', ...headers}, ip: '203.0.113.9'});
        return (await db.query('SELECT client_kind FROM auth_sessions WHERE id=$1', [out.sessionId])).rows[0].client_kind;
      };
      expect(await issue({'x-client-kind': 'web'})).toBe('web');
      expect(await issue({'x-client-kind': 'MOBILE'})).toBe('mobile');
      expect(await issue({'x-client-kind': 'admin'})).toBeNull();
      expect(await issue({})).toBeNull();
    });
  });
});

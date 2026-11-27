/**
 * v10.6: the device-side PATPS routes over REAL signed HTTP (not handler calls). The device signs the exact request bytes with its hardware key (R6-V2: method, target, device id,
 * nonce, timestamp, body hash) and the request also carries the owner's token; the body carries a second, event-level signature of the inner text. Covers a valid request, replay,
 * stale and future timestamps, a tampered body, another key, missing or wrong identity, a revoked key, an invalid event signature, and the effects (quarantine, policy receipt,
 * REP incident, disk posture). Needs RUN_DB_TESTS=1; scratch database only.
 */
const crypto = require('crypto');
const {execSync} = require('child_process');
const path = require('path');
const request = require('supertest');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const {canonical} = require('../src/r6/crypto.cjs');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const SIGNALS = '/api/v1/r7/agent/arpe/signals';
const RECEIPT = '/api/v1/r7/agent/arpe/policy-receipt';
const EVENTS = '/api/v1/r7/agent/rep/events';
const POSTURE = '/api/v1/r7/agent/rep/disk-posture';

describeDb('v10.6 PATPS device routes over signed HTTP (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken;
  const uuid = () => crypto.randomUUID();
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
  const n = async (table, where = 'true', params = []) => (await db.query(`SELECT count(*)::int c FROM ${table} WHERE ${where}`, params)).rows[0].c;

  async function createUser() {
    const id = uuid(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Signed User',TRUE,'USER','pro','pro','active',25,3,TRUE)`, [id, email]);
    const sid = uuid();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),NOW())`, [sid, id, uuid(), new Date(Date.now() + 86400000)]);
    return {id, token: signAccessToken({sub: id, email, sid})};
  }
  /** A phone with an enrolled P-256 key (the row id is the key id the device names in x-r6-key-id) and a fresh R7 trust record. */
  async function createDevice(userId, {os = 'Android'} = {}) {
    const id = uuid(); const kp = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    await db.query(`INSERT INTO devices (id,"userId",name,type,os_family,model,"serialNumber",trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE',$4,'Galaxy A03s','RF8M0123ABCD','verified',NOW())`, [id, userId, `Phone ${id.slice(0, 5)}`, os]);
    const key = (await db.query(`INSERT INTO r6_device_keys (user_id,device_id,platform,public_key_pem,key_fingerprint,attestation_evidence_hash) VALUES ($1,$2,'android',$3,$4,$5) RETURNING id`, [userId, id, kp.publicKey.export({type: 'spki', format: 'pem'}), uuid(), 'a'.repeat(64)])).rows[0];
    await db.query(`INSERT INTO r7.device_trust(device_id,owner_id,state,r6_key_id,attested_at,last_verified_at,risk_score) VALUES ($1,$2,'verified',$3,now(),now(),10)`, [id, userId, key.id]);
    return {id, userId, keyId: key.id, kp};
  }
  const sign = (kp, text) => crypto.sign('sha256', Buffer.from(text), {key: kp.privateKey, dsaEncoding: 'der'}).toString('base64url');

  /**
   * Builds a signed request: `inner` is the event JSON (signed on its own, header x-event-signature), the HTTP body is {rawBody: <that text>}, and the whole request is signed R6-V2.
   * `over` lets a test break exactly one thing.
   */
  function build(u, d, target, inner, over = {}) {
    const rawInner = over.rawInner ?? JSON.stringify(inner);
    const body = over.body ?? JSON.stringify({rawBody: rawInner});
    const nonce = over.nonce ?? crypto.randomBytes(12).toString('hex');
    const timestamp = over.timestamp ?? Date.now();
    const deviceId = over.deviceId ?? d.id;
    const signedBody = over.signedBody ?? body; // what the signature covers (differs from `body` for a tamper test)
    const message = canonical({method: 'POST', target, deviceId, nonce, timestamp, body: Buffer.from(signedBody)});
    const headers = {
      'x-r6-key-id': over.keyId ?? d.keyId, 'x-r6-nonce': nonce, 'x-r6-timestamp': String(timestamp), 'x-r6-device-id': deviceId,
      'x-r6-signature': over.requestSignature ?? sign(over.kp ?? d.kp, message), 'x-event-signature': over.eventSignature ?? sign(d.kp, rawInner),
    };
    for (const name of over.drop || []) delete headers[name];
    return {headers, body, send: () => request(app).post(target).set('Authorization', `Bearer ${(over.token ?? u.token)}`).set(headers).set('Content-Type', 'application/json').send(body)};
  }
  const signal = (over = {}) => ({signalId: `sig-${uuid()}`, signal: 'HEARTBEAT', confidence: 'LOW', evidenceDigest: sha('e'), ...over});
  const event = (over = {}) => ({eventId: `evt-${uuid()}`, occurredAt: new Date().toISOString(), sequence: 1, type: 'RANSOMWARE_BEHAVIOR', severity: 'CRITICAL', summary: 'test', evidence: {}, ...over});

  beforeAll(async () => {
    execSync('npx tsc -p engines', {cwd: path.resolve(__dirname, '..'), stdio: 'ignore'});
    scratch = await createScratchDatabase('isavecloud_v106_signed_http_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v106-signed-http'});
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
  }, 300000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('a valid signed request', () => {
    it('is accepted on every device route and does its work', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await build(u, d, SIGNALS, signal()).send()).status).toBe(202);
      expect(await n('arpe_management_signals', `device_id=$1 AND signal='HEARTBEAT'`, [d.id])).toBe(1);
      const ev = event();
      const res = await build(u, d, EVENTS, ev).send();
      expect([res.status, res.body]).toEqual([202, {accepted: true, incidentCreated: true}]);
      expect(await n('endpoint_security_incidents', `device_id=$1 AND incident_type='POSSIBLE_RANSOMWARE'`, [d.id])).toBe(1);
      const win = await createDevice(u.id, {os: 'Windows'});
      await db.query(`UPDATE devices SET type='LAPTOP', model='ThinkPad' WHERE id=$1`, [win.id]);
      const post = {state: 'ENABLED', mechanism: 'BitLocker', volumeId: 'C:', collectedAt: new Date().toISOString(), evidenceDigest: 'e'.repeat(64), source: 'SIGNED_AGENT'};
      expect((await build(u, win, POSTURE, post).send()).status).toBe(202);
      expect((await db.query(`SELECT state, source FROM endpoint_disk_posture WHERE device_id=$1`, [win.id])).rows[0]).toEqual({state: 'ENABLED', source: 'SIGNED_AGENT'});
    });

    it('"management removed" over signed HTTP quarantines the device, and the cut-off key is refused on the very next request', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      expect((await build(u, d, SIGNALS, signal({signal: 'MANAGEMENT_REMOVED', confidence: 'HIGH'})).send()).status).toBe(202);
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d.id])).rows[0].state).toBe('revoked');
      expect(await n('r6_device_keys', `device_id=$1 AND status='active'`, [d.id])).toBe(0);
      expect(await n('arpe_backup_holds', 'device_id=$1', [d.id])).toBe(1);
      const after = await build(u, d, SIGNALS, signal()).send();
      expect([after.status, after.body.code]).toEqual([403, 'DEVICE_NOT_ENROLLED']);
    });

    it('a signed policy receipt moves a queued policy to applied, once', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const receiptId = (await db.query(`INSERT INTO arpe_platform_policy_receipts (tenant_id,device_id,platform,policy_version,status) VALUES ($1,$2,'ANDROID','ARPE-2.0','QUEUED') RETURNING id`, [u.id, d.id])).rows[0].id;
      const ok = await build(u, d, RECEIPT, {receiptId, status: 'APPLIED', evidenceDigest: sha('r')}).send();
      expect([ok.status, ok.body.status]).toEqual([200, 'APPLIED']);
      const again = await build(u, d, RECEIPT, {receiptId, status: 'APPLIED', evidenceDigest: sha('r2')}).send();
      expect(again.status).toBe(409);
    });
  });

  describe('replay, freshness and signature checks (every device route)', () => {
    const routes = [[SIGNALS, () => signal()], [EVENTS, () => event({type: 'HEARTBEAT', severity: 'INFO'})]];

    it.each(routes)('%s: replaying the same signed request (same nonce) is refused', async (target, make) => {
      const u = await createUser(); const d = await createDevice(u.id);
      const first = build(u, d, target, make());
      expect((await first.send()).status).toBe(202);
      const replay = await first.send(); // identical headers and body, so identical nonce
      expect([replay.status, replay.body.code]).toEqual([409, 'REPLAY_DETECTED']);
    });

    it.each(routes)('%s: a stale or future timestamp is refused', async (target, make) => {
      const u = await createUser(); const d = await createDevice(u.id);
      for (const timestamp of [Date.now() - 10 * 60 * 1000, Date.now() + 10 * 60 * 1000]) {
        const res = await build(u, d, target, make(), {timestamp}).send();
        expect([res.status, res.body.code]).toEqual([401, 'DEVICE_SIGNATURE_EXPIRED']);
      }
    });

    it.each(routes)('%s: a body changed after signing, a different key, a different target and a missing signature are refused', async (target, make) => {
      const u = await createUser(); const d = await createDevice(u.id);
      const original = build(u, d, target, make());
      const tampered = await build(u, d, target, make(), {signedBody: original.body}).send(); // signed one body, sent another
      expect([tampered.status, tampered.body.code]).toEqual([403, 'BAD_DEVICE_SIGNATURE']);
      const stranger = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
      const other = await build(u, d, target, make(), {kp: stranger}).send();
      expect([other.status, other.body.code]).toEqual([403, 'BAD_DEVICE_SIGNATURE']);
      const moved = build(u, d, target, make()); // signed for another path: it cannot be replayed against this one
      const movedSignature = sign(d.kp, canonical({method: 'POST', target: '/somewhere/else', deviceId: d.id, nonce: moved.headers['x-r6-nonce'], timestamp: Number(moved.headers['x-r6-timestamp']), body: Buffer.from(moved.body)}));
      const movedRes = await request(app).post(target).set('Authorization', `Bearer ${u.token}`).set({...moved.headers, 'x-r6-signature': movedSignature}).set('Content-Type', 'application/json').send(moved.body);
      expect([movedRes.status, movedRes.body.code]).toEqual([403, 'BAD_DEVICE_SIGNATURE']);
      const unsigned = await build(u, d, target, make(), {drop: ['x-r6-signature', 'x-r6-nonce']}).send();
      expect([unsigned.status, unsigned.body.code]).toEqual([401, 'DEVICE_SIGNATURE_REQUIRED']);
      expect(await n('arpe_management_signals', 'device_id=$1', [d.id])).toBe(0);
      expect(await n('endpoint_security_events', 'device_id=$1', [d.id])).toBe(0);
    });

    it.each(routes)("%s: another owner's device, another owner's token, an unknown key id and a revoked key are refused", async (target, make) => {
      const u = await createUser(); const other = await createUser(); const d = await createDevice(u.id); const theirs = await createDevice(other.id);
      expect((await build(u, theirs, target, make()).send()).body.code).toBe('DEVICE_NOT_ENROLLED'); // my token, their device
      expect((await build(other, d, target, make()).send()).body.code).toBe('DEVICE_NOT_ENROLLED'); // their token, my device
      expect((await build(u, d, target, make(), {keyId: uuid()}).send()).body.code).toBe('DEVICE_KEY_REVOKED'); // a key id that is not the active one
      expect((await request(app).post(target).set(build(u, d, target, make()).headers).send('{}')).status).toBe(401); // the owner's token is also required
      await db.query(`UPDATE r6_device_keys SET status='revoked' WHERE device_id=$1`, [d.id]);
      expect((await build(u, d, target, make()).send()).body.code).toBe('DEVICE_NOT_ENROLLED');
    });
  });

  describe('the event-level signature (second layer)', () => {
    it('a request that passes the device signature still needs the inner text to be signed by the same key', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const stranger = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
      const ev = event();
      const forged = await build(u, d, EVENTS, ev, {eventSignature: sign(stranger, JSON.stringify(ev))}).send();
      expect([forged.status, forged.body.code]).toEqual([401, 'INVALID_EVENT_SIGNATURE']);
      const swapped = await build(u, d, SIGNALS, signal(), {eventSignature: sign(d.kp, 'not the body')}).send();
      expect([swapped.status, swapped.body.code]).toEqual([401, 'INVALID_EVENT_SIGNATURE']);
      expect(await n('endpoint_security_events', 'device_id=$1', [d.id])).toBe(0);
      expect(await n('arpe_management_signals', 'device_id=$1', [d.id])).toBe(0);
    });

    it('a device cannot claim a reset or attestation failure about itself over HTTP either', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      for (const s of ['RESET_SUSPECTED', 'ATTESTATION_FAILED']) expect((await build(u, d, SIGNALS, signal({signal: s})).send()).status).toBe(403);
      expect((await db.query(`SELECT state FROM r7.device_trust WHERE device_id=$1`, [d.id])).rows[0].state).toBe('verified');
    });

    it('a replayed signal or event id inside a NEW signed request is still refused (application-level replay protection)', async () => {
      const u = await createUser(); const d = await createDevice(u.id);
      const s = signal(); const ev = event({type: 'HEARTBEAT', severity: 'INFO'});
      expect((await build(u, d, SIGNALS, s).send()).status).toBe(202);
      expect((await build(u, d, SIGNALS, s).send()).status).toBe(409); // new nonce, same signalId
      expect((await build(u, d, EVENTS, ev).send()).status).toBe(202);
      expect((await build(u, d, EVENTS, ev).send()).status).toBe(409); // new nonce, same eventId
    });
  });

  it('repeated invalid signatures from one device are rate limited', async () => {
    const u = await createUser(); const d = await createDevice(u.id);
    const stranger = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    const codes = [];
    // The limit is 20 failures per minute window; if the window rolls over mid-run the count restarts, so keep going until it trips (bounded).
    for (let i = 0; i < 70 && !codes.includes(429); i += 1) codes.push((await build(u, d, SIGNALS, signal(), {kp: stranger}).send()).status);
    expect(codes).toContain(429);
    expect((await build(u, d, SIGNALS, signal()).send()).status).toBe(429); // even a correct request waits out the window
  });
});

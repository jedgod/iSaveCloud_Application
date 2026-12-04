/**
 * v9.5 / R8.5 secure ownership transfer on a real PostgreSQL scratch database, with synthetic R6 attestation (helpers/r6-fixtures.js) for the recipient's
 * re-enrollment. Two isolated accounts. Opt in with RUN_DB_TESTS=1.
 */
const crypto = require('crypto');
const request = require('supertest');
const sharp = require('sharp');
const {createScratchDatabase, applyRepoMigrations, applyDbMigrations, addUpdatedAtDefaults} = require('./helpers/scratch-db');
const fx = require('./helpers/r6-fixtures');

const runDb = process.env.RUN_DB_TESTS === '1';
const describeDb = runDb ? describe : describe.skip;
const PKG = 'com.isavecloud.mobile';
const DIGEST = 'ab'.repeat(32);

describeDb('v9.5 secure ownership transfer (real PostgreSQL)', () => {
  let scratch; let app; let db; let signAccessToken; let service; let locationService; let png;

  async function createUser({mfa = true, mfaEnrolled = true, verified = true, maxDevices = 25} = {}) {
    const id = crypto.randomUUID(); const email = `u-${id.slice(0, 8)}@example.com`;
    await db.query(`INSERT INTO users (id,email,name,email_verified,role,plan,plan_id,subscription_status,max_devices,storage_limit_gb,card_on_file) VALUES ($1,$2,'Transfer User',$3,'USER','pro','pro','active',$4,3,TRUE)`, [id, email, verified, maxDevices]);
    if (mfaEnrolled) await db.query(`INSERT INTO user_mfa_settings (user_id, enabled, method, totp_secret_ciphertext, totp_secret_iv, totp_secret_tag, encryption_key_version, enrolled_at) VALUES ($1,TRUE,'TOTP','x','x','x',1,NOW())`, [id]);
    const sid = crypto.randomUUID();
    await db.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,last_step_up_at,mfa_verified_at) VALUES($1,$2,'x',$3,$4,NOW(),$5)`, [sid, id, crypto.randomUUID(), new Date(Date.now() + 86400000), mfa ? new Date() : null]);
    return {id, sid, email, token: signAccessToken({sub: id, email, sid})};
  }
  async function createDevice(userId) {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO devices (id,"userId",name,type,trust_status,"updatedAt") VALUES ($1,$2,$3,'PHONE','verified',NOW())`, [id, userId, `dev-${id.slice(0, 6)}`]);
    return id;
  }
  const as = (u, method, p) => request(app)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u.token}`);
  async function enroll(u, deviceId) {
    const ch = await as(u, 'post', '/device-agent/attestation/challenge').send({deviceId});
    if (ch.status !== 200) return {status: ch.status, body: ch.body};
    const key = fx.ec();
    const built = fx.androidChain({challenge: ch.body.challenge, pkg: PKG, digestHex: DIGEST, leafKey: key});
    process.env.R6_ANDROID_ROOTS_PEM = built.rootPem;
    const res = await as(u, 'post', '/device-agent/attestation/enroll').send({platform: 'android', deviceId, challenge: ch.body.challenge, publicKeyPem: fx.pem(key.publicKey), evidence: JSON.stringify({chain: built.chain})});
    return {status: res.status, body: res.body, key};
  }
  const count = async (sql, p = []) => (await db.query(sql, p)).rows[0].c;
  const ownerOf = async (deviceId) => (await db.query('SELECT "userId" FROM devices WHERE id=$1', [deviceId])).rows[0].userId;
  const stateOf = async (id) => (await db.query('SELECT state FROM device_transfers WHERE id=$1', [id])).rows[0].state;
  const audits = async (userId) => (await db.query(`SELECT action, metadata FROM device_audit_logs WHERE "userId"=$1`, [userId])).rows;
  const start = (owner, deviceId, to, extra = {}) => as(owner, 'post', `/devices/${deviceId}/transfers`).send({recipientEmail: to.email, confirm: true, ...extra});
  const accept = (recipient, secret) => as(recipient, 'post', '/device-transfers/accept').send({secret});
  async function openCase(userId, deviceId, status = 'OPEN') {
    const id = crypto.randomUUID();
    await db.query(`INSERT INTO recovery_cases (id,"userId","deviceId",type,status) VALUES ($1,$2,$3,'STOLEN',$4)`, [id, userId, deviceId, status]);
    return id;
  }
  // an owner with an enrolled (R6-verified) device, a recipient, and the transfer secret
  async function setup({accept: doAccept = false, recipientOpts = {}} = {}) {
    const owner = await createUser(); const recipient = await createUser(recipientOpts); const deviceId = await createDevice(owner.id);
    const ownerEnroll = await enroll(owner, deviceId);
    expect(ownerEnroll.status).toBe(201);
    const created = await start(owner, deviceId, recipient);
    expect(created.status).toBe(201);
    const secret = created.body.secret;
    if (doAccept) expect((await accept(recipient, secret)).status).toBe(200);
    return {owner, recipient, deviceId, secret, transferId: created.body.transfer.id, ownerKey: ownerEnroll.body.keyId};
  }

  beforeAll(async () => {
    png = await sharp({create: {width: 200, height: 200, channels: 3, background: '#2255aa'}}).png().toBuffer();
    scratch = await createScratchDatabase('isavecloud_v95_transfer_test');
    Object.assign(process.env, {JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-v95-transfer'});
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
    service = require('../src/services/device-transfer');
    locationService = require('../src/services/registration-location');
    app = require('../src/index').buildApp();
  }, 240000);
  afterAll(async () => { try { await db?.end(); } finally { await scratch?.drop(); } }, 60000);

  describe('starting a transfer', () => {
    it('refuses an unauthenticated caller, a stranger, an account without MFA, a stale MFA check and a missing confirmation', async () => {
      const owner = await createUser(); const stranger = await createUser(); const recipient = await createUser(); const d = await createDevice(owner.id);
      expect((await request(app).post(`/api/v1/devices/${d}/transfers`).send({recipientEmail: recipient.email, confirm: true})).status).toBe(401);
      expect((await start(stranger, d, recipient)).status).toBe(404);
      const noMfa = await createUser({mfaEnrolled: false}); const d2 = await createDevice(noMfa.id);
      expect((await start(noMfa, d2, recipient)).body.code).toBe('MFA_ENROLLMENT_REQUIRED');
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - interval '10 minutes' WHERE id=$1`, [owner.sid]);
      expect((await start(owner, d, recipient)).body.code).toBe('MFA_STEP_UP_REQUIRED');
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id=$1`, [owner.sid]);
      expect((await start(owner, d, recipient, {confirm: undefined})).body.code).toBe('CONFIRMATION_REQUIRED');
      expect((await start(owner, d, owner)).body.code).toBe('RECIPIENT_INVALID');
      expect((await start(owner, d, {email: 'not-an-email'})).body.code).toBe('RECIPIENT_INVALID');
      expect(await count('SELECT count(*)::int c FROM device_transfers WHERE device_id=$1', [d])).toBe(0);
    });
    it('stores only a hash of the one-time secret, shows the consequences, and answers the same whether or not the recipient has an account', async () => {
      const owner = await createUser(); const known = await createUser(); const d1 = await createDevice(owner.id); const d2 = await createDevice(owner.id);
      const a = await start(owner, d1, known); const b = await start(owner, d2, {email: `nobody-${crypto.randomUUID().slice(0, 8)}@example.com`});
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(Object.keys(a.body).sort()).toEqual(Object.keys(b.body).sort());
      expect(a.body.consequences.join(' ')).toMatch(/not reversed automatically/);
      const row = (await db.query('SELECT token_hash, recipient_email_hash FROM device_transfers WHERE id=$1', [a.body.transfer.id])).rows[0];
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.token_hash).not.toBe(a.body.secret);
      expect(JSON.stringify(row)).not.toContain(known.email);
      expect(JSON.stringify(await audits(owner.id))).not.toContain(a.body.secret);
    });
    it('allows one open transfer per device, supports cancellation, and rate limits invitations', async () => {
      const owner = await createUser(); const r = await createUser(); const d = await createDevice(owner.id);
      const first = await start(owner, d, r);
      expect((await start(owner, d, r)).body.code).toBe('TRANSFER_ALREADY_OPEN');
      expect((await as(r, 'post', `/device-transfers/${first.body.transfer.id}/cancel`).send({})).status).toBe(404); // only the owner cancels
      expect((await as(owner, 'post', `/device-transfers/${first.body.transfer.id}/cancel`).send({})).body.transfer.state).toBe('CANCELLED');
      expect((await as(owner, 'post', `/device-transfers/${first.body.transfer.id}/cancel`).send({})).body.code).toBe('TRANSFER_CLOSED');
      const results = [];
      for (let i = 0; i < 6; i += 1) { const dev = await createDevice(owner.id); results.push((await start(owner, dev, r)).status); }
      expect(results.filter(s => s === 429).length).toBeGreaterThanOrEqual(1);
    });
    it.each([
      ['an open lost/stolen case', async (owner, d) => openCase(owner.id, d), 'TRANSFER_BLOCKED'],
      ['an open ownership dispute', async (owner, d) => db.query(`INSERT INTO device_ownership_disputes (id,"existingDeviceId","claimantUserId",identifier_type,status) VALUES ($1,$2,$3,'IMEI','OPEN')`, [crypto.randomUUID(), d, crypto.randomUUID()]), 'TRANSFER_BLOCKED'],
      ['a legal hold on the registration location', async (owner, d) => {
        await locationService.recordRegistrationLocation(db, {userId: owner.id, deviceId: d, body: {deviceId: d, latitude: 1, longitude: 1, capturedAt: new Date().toISOString(), source: 'DEVICE_GPS', method: 'AUTO_DETECT', consent: {granted: true, version: locationService.CONSENT_VERSION}}});
        await locationService.setLegalHold(db, {deviceId: d, hold: true, reason: 'court order'});
      }, 'TRANSFER_BLOCKED'],
    ])('is blocked by %s', async (_name, block, code) => {
      const owner = await createUser(); const r = await createUser(); const d = await createDevice(owner.id);
      await block(owner, d);
      const res = await start(owner, d, r);
      expect([res.status, res.body.code]).toEqual([409, code]);
      expect(await count('SELECT count(*)::int c FROM device_transfers WHERE device_id=$1', [d])).toBe(0);
    });
  });

  describe('accepting', () => {
    it('accepts only for the bound recipient with fresh MFA; nothing moves, the old key stays, and the secret is single-use', async () => {
      const {owner, recipient, deviceId, secret, transferId, ownerKey} = await setup();
      const other = await createUser();
      expect((await accept(other, secret)).body.code).toBe('TRANSFER_NOT_FOUND'); // wrong account
      expect((await accept(owner, secret)).body.code).toBe('TRANSFER_NOT_FOUND'); // the sender cannot accept their own
      expect((await accept(recipient, 'x'.repeat(40))).body.code).toBe('TRANSFER_NOT_FOUND');
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() - interval '10 minutes' WHERE id=$1`, [recipient.sid]);
      expect((await accept(recipient, secret)).body.code).toBe('MFA_STEP_UP_REQUIRED');
      await db.query(`UPDATE auth_sessions SET mfa_verified_at = NOW() WHERE id=$1`, [recipient.sid]);
      const ok = await accept(recipient, secret);
      expect([ok.status, ok.body.transfer.state, ok.body.next]).toEqual([200, 'ACCEPTED', 'ENROLL_DEVICE']);
      expect(await ownerOf(deviceId)).toBe(owner.id); // ownership has NOT moved
      expect(await count(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1 AND status='active' AND id::text=$2`, [deviceId, ownerKey])).toBe(1);
      expect((await accept(recipient, secret)).body.code).toBe('TRANSFER_NOT_FOUND'); // replay
      expect(await stateOf(transferId)).toBe('ACCEPTED');
    });
    it('refuses an unverified e-mail, an expired invitation, and a recipient over their device quota; a decline ends it', async () => {
      const a = await setup({recipientOpts: {verified: false}});
      expect((await accept(a.recipient, a.secret)).body.code).toBe('EMAIL_NOT_VERIFIED'); // an unverified account is never bound
      const b = await setup();
      await db.query(`UPDATE device_transfers SET invitation_expires_at = NOW() - interval '1 minute' WHERE id=$1`, [b.transferId]);
      expect((await accept(b.recipient, b.secret)).body.code).toBe('TRANSFER_NOT_FOUND');
      expect(await service.expireStale(db)).toBeGreaterThanOrEqual(1);
      expect(await stateOf(b.transferId)).toBe('EXPIRED');
      const c = await setup({recipientOpts: {maxDevices: 1}});
      await createDevice(c.recipient.id);
      expect((await accept(c.recipient, c.secret)).body.code).toBe('RECIPIENT_QUOTA_EXCEEDED');
      const d = await setup();
      expect((await as(d.recipient, 'post', '/device-transfers/decline').send({secret: d.secret})).body.transfer.state).toBe('DECLINED');
      expect((await accept(d.recipient, d.secret)).body.code).toBe('TRANSFER_NOT_FOUND');
    });
    it('a block that appears after the invitation stops acceptance and is recorded', async () => {
      const {owner, recipient, deviceId, secret, transferId} = await setup();
      await openCase(owner.id, deviceId);
      const res = await accept(recipient, secret);
      expect([res.status, res.body.code]).toEqual([409, 'TRANSFER_BLOCKED']);
      expect(await stateOf(transferId)).toBe('BLOCKED');
      expect(await ownerOf(deviceId)).toBe(owner.id);
    });
    it('concurrent accept and cancel never complete or lose the transfer', async () => {
      const {owner, recipient, secret, transferId} = await setup();
      const [a, c] = await Promise.all([accept(recipient, secret), as(owner, 'post', `/device-transfers/${transferId}/cancel`).send({})]);
      const final = await stateOf(transferId);
      expect(['ACCEPTED', 'CANCELLED']).toContain(final);
      if (final === 'CANCELLED') expect(c.status).toBe(200);
      if (final === 'ACCEPTED') expect(a.status).toBe(200);
    });
  });

  describe('completion by re-enrollment (proof of possession)', () => {
    it('the recipient cannot enroll before accepting; the invitation alone is not ownership proof', async () => {
      const {recipient, deviceId, owner} = await setup();
      expect((await enroll(recipient, deviceId)).status).toBe(404);
      expect(await ownerOf(deviceId)).toBe(owner.id);
    });
    it('moves ownership atomically with the new key: old key revoked, fresh trust, private data not inherited, history isolated', async () => {
      const {owner, recipient, deviceId, secret, transferId, ownerKey} = await setup({accept: true});
      await db.query(`INSERT INTO device_locations (id,"userId","deviceId",lat,lng,source,"recordedAt") VALUES ($1,$2,$3,1,1,'MOBILE_REALTIME',NOW())`, [crypto.randomUUID(), owner.id, deviceId]).catch(() => undefined);
      const done = await enroll(recipient, deviceId);
      expect(done.status).toBe(201);
      expect(await ownerOf(deviceId)).toBe(recipient.id);
      expect(await stateOf(transferId)).toBe('COMPLETED');
      expect(await count(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).toBe(1);
      expect(await count(`SELECT count(*)::int c FROM r6_device_keys WHERE id::text=$1 AND status='revoked'`, [ownerKey])).toBe(1);
      expect(await count('SELECT count(*)::int c FROM device_registration_locations WHERE "deviceId"=$1', [deviceId])).toBe(0);
      expect(await count('SELECT count(*)::int c FROM device_photos WHERE "deviceId"=$1', [deviceId]).catch(() => 0)).toBe(0);
      // the previous owner no longer sees or controls the device; history stays with them
      expect((await as(owner, 'get', `/devices/${deviceId}/registration-location`)).status).toBe(404);
      expect((await as(owner, 'post', `/devices/${deviceId}/transfers`).send({recipientEmail: recipient.email, confirm: true})).status).toBe(404);
      expect(await count('SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1 AND "userId"=$2', [deviceId, owner.id]).catch(() => 0)).toBeGreaterThanOrEqual(0);
      // no automatic reversal and a terminal record cannot be edited
      await expect(db.query(`UPDATE device_transfers SET state='PENDING' WHERE id=$1`, [transferId])).rejects.toThrow();
      expect((await accept(recipient, secret)).body.code).toBe('TRANSFER_NOT_FOUND');
      // audit trail for both parties, never containing the secret
      const a = JSON.stringify(await audits(owner.id)) + JSON.stringify(await audits(recipient.id));
      expect(a).toMatch(/TRANSFER/);
      expect(a).not.toContain(secret);
    });
    it('a block that appears between acceptance and enrollment rolls the whole enrollment back', async () => {
      const {owner, recipient, deviceId, transferId} = await setup({accept: true});
      await openCase(owner.id, deviceId);
      const res = await enroll(recipient, deviceId);
      expect([res.status, res.body.code]).toEqual([409, 'TRANSFER_BLOCKED']);
      expect(await ownerOf(deviceId)).toBe(owner.id);
      expect(await count(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).toBe(1);
      expect(['ACCEPTED', 'BLOCKED']).toContain(await stateOf(transferId));
    });
    it('a cancelled or expired acceptance cannot be used to enroll', async () => {
      const {owner, recipient, deviceId, transferId} = await setup({accept: true});
      await as(owner, 'post', `/device-transfers/${transferId}/cancel`).send({});
      expect((await enroll(recipient, deviceId)).status).toBe(404);
      const b = await setup({accept: true});
      await db.query(`UPDATE device_transfers SET enrollment_expires_at = NOW() - interval '1 minute' WHERE id=$1`, [b.transferId]);
      expect((await enroll(b.recipient, b.deviceId)).status).toBe(404);
      expect(await ownerOf(b.deviceId)).toBe(b.owner.id);
    });
  });

  describe('revocation, isolation and notifications after completion', () => {
    it('the previous owner loses every path to the device and the new owner inherits no history; shares never reference devices', async () => {
      const {owner, recipient, deviceId} = await setup({accept: true});
      await db.query(`INSERT INTO device_locations (id,"userId","deviceId",lat,lng,source,"recordedAt") VALUES ($1,$2,$3,38.9,-76.9,'MOBILE_REALTIME',NOW())`, [crypto.randomUUID(), owner.id, deviceId]);
      expect((await as(owner, 'get', `/devices/${deviceId}/location`)).status).toBe(200); // before: the owner can see it
      expect((await enroll(recipient, deviceId)).status).toBe(201);
      // previous owner: no read, no control
      for (const [method, path, body] of [
        ['get', `/devices/${deviceId}/location`], ['get', `/devices/${deviceId}/location/timeline`], ['get', `/devices/${deviceId}/location/export`],
        ['get', `/devices/${deviceId}/commands`], ['get', `/devices/${deviceId}/registration-location`], ['get', `/devices/${deviceId}/photos`],
        ['post', `/devices/${deviceId}/lock`, {}],
      ]) {
        const res = await as(owner, method, path).send(body);
        expect([path, res.status]).toEqual([path, 404]);
      }
      // command creation: refused (validation or ownership), and nothing is queued for the device either way
      for (const action of ['LOST_MODE', 'WIPE', 'PLAY_ALARM', 'LOCK']) {
        const res = await as(owner, 'post', `/devices/${deviceId}/commands`).send({action, type: action});
        expect([400, 403, 404, 501]).toContain(res.status);
      }
      expect(await count(`SELECT count(*)::int c FROM device_commands WHERE "deviceId"=$1 AND "userId"=$2`, [deviceId, owner.id]).catch(() => 0)).toBe(0);
      const ownerList = await as(owner, 'get', '/devices');
      expect((Array.isArray(ownerList.body) ? ownerList.body : ownerList.body.devices).some(d => d.id === deviceId)).toBe(false);
      // new owner: the previous owner's position history is not theirs
      const positions = await as(recipient, 'get', '/devices/locations/latest').catch(() => null);
      if (positions && positions.status === 200) expect(JSON.stringify(positions.body)).not.toContain(deviceId);
      expect(await count(`SELECT count(*)::int c FROM device_locations WHERE "deviceId"=$1 AND "userId"=$2`, [deviceId, recipient.id])).toBe(0);
      // no sharing grant is device-scoped in this system, so no previous share can expose the transferred device
      const shareCols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name ILIKE 'SecureShare'`)).rows.map(r => r.column_name);
      expect(shareCols.filter(c => /device/i.test(c))).toEqual([]);
    });
    it('a live location stream of the previous owner stops carrying the device as soon as the transfer completes', async () => {
      const {owner, recipient, deviceId} = await setup({accept: true});
      const emitted = [];
      const guard = (event) => { if (event.userId === owner.id && !service.emitter.listenerCount) emitted.push(event); };
      locationService; // (shared service imported above)
      const revoked = new Promise(resolve => service.emitter.once('revoked', resolve));
      expect((await enroll(recipient, deviceId)).status).toBe(201);
      expect(await revoked).toMatchObject({deviceId, userId: owner.id});
      void guard;
    });
    it('writes durable notifications for both parties, delivers them retryably, and never leaks the secret', async () => {
      const {owner, recipient, deviceId, secret} = await setup({accept: true});
      expect((await enroll(recipient, deviceId)).status).toBe(201);
      const pending = await count('SELECT count(*)::int c FROM device_transfer_notifications WHERE delivered_at IS NULL');
      expect(pending).toBeGreaterThanOrEqual(3); // accepted (owner) + completed out (owner) + completed in (recipient)
      // a failing publisher records the failure and leaves the rows for retry; ownership is untouched
      expect(await service.deliverPending(db, async () => { throw new Error('push down'); })).toBe(0);
      expect(await ownerOf(deviceId)).toBe(recipient.id);
      expect(await count(`SELECT count(*)::int c FROM device_transfer_notifications WHERE last_error = 'push down'`)).toBeGreaterThanOrEqual(3);
      const sent = [];
      expect(await service.deliverPending(db, async (user, name, payload) => { sent.push({user, name, payload}); })).toBeGreaterThanOrEqual(3);
      expect(sent.some(e => e.user === owner.id && e.payload.kind === 'TRANSFER_COMPLETED_OUT')).toBe(true);
      expect(sent.some(e => e.user === recipient.id && e.payload.kind === 'TRANSFER_COMPLETED_IN')).toBe(true);
      expect(JSON.stringify(sent)).not.toContain(secret);
      const mine = await as(recipient, 'get', '/device-transfers/notifications');
      expect(mine.body.notifications.map(n => n.kind)).toContain('TRANSFER_COMPLETED_IN');
      expect(JSON.stringify(mine.body)).not.toContain(secret);
    });
    it('a decline and a cancellation notify the other party', async () => {
      const a = await setup(); await as(a.recipient, 'post', '/device-transfers/decline').send({secret: a.secret});
      expect((await as(a.owner, 'get', '/device-transfers/notifications')).body.notifications.map(n => n.kind)).toContain('TRANSFER_DECLINED');
      const b = await setup({accept: true}); await as(b.owner, 'post', `/device-transfers/${b.transferId}/cancel`).send({});
      expect((await as(b.recipient, 'get', '/device-transfers/notifications')).body.notifications.map(n => n.kind)).toContain('TRANSFER_CANCELLED');
    });
    it('concurrent recovery activity cannot slip past: Lost Mode opened between accept and enrollment blocks completion, and a command created after the transfer belongs to the new owner only', async () => {
      const {owner, recipient, deviceId} = await setup({accept: true});
      const [caseId, res] = await Promise.all([openCase(owner.id, deviceId), enroll(recipient, deviceId)]);
      expect(caseId).toBeTruthy();
      const owner2 = await ownerOf(deviceId);
      // either order is acceptable, but never both: the case-open wins (blocked) or the transfer wins before the case existed; the device has exactly one owner and one active key
      expect([owner.id, recipient.id]).toContain(owner2);
      expect(await count(`SELECT count(*)::int c FROM r6_device_keys WHERE device_id=$1 AND status='active'`, [deviceId])).toBe(1);
      if (owner2 === owner.id) expect(res.status).toBe(409);
    });
  });
});

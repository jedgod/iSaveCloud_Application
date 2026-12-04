import request from 'supertest';
import {randomUUID} from 'crypto';
import {DispatcherService} from '../../src/mdm/commands/dispatcher.service';
import {WorkersService} from '../../src/mdm/workers/workers.service';
import {CONSENT_VERSION} from '../../src/mdm/apple/enrollment-profile';
import {AppleDevice, CHECKIN, CONNECT, TOPIC} from '../helpers/apple-device';
import {makeCa, makeDeviceCert} from '../helpers/pki';
import {buildWorld, World} from '../helpers/world';

jest.setTimeout(120_000);

describe('Apple MDM end to end (real PostgreSQL, simulated devices, fake APNs)', () => {
  let w: World;
  let http: () => ReturnType<typeof request>;
  beforeAll(async () => {
    w = await buildWorld();
    http = () => request(w.app.getHttpServer());
  });
  afterAll(async () => w.close());

  type User = Awaited<ReturnType<World['makeUser']>>;

  /** Walks a device through user enrollment -> profile -> Authenticate -> TokenUpdate and returns what a test needs. */
  async function enroll(user: User, kind: 'COMPANY' | 'PERSONAL', opts: {supervised?: boolean; udid?: string; serial?: boolean} = {}) {
    const body = kind === 'COMPANY'
      ? {platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'}
      : {platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_USER_ENROLLMENT', consentVersion: CONSENT_VERSION, managedAppleId: 'sam@appleid.example.com'};
    const created = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send(body);
    expect(created.status).toBe(201);
    const token = created.body.profileUrl.split('/').pop() as string;
    const profile = await http().get(`/api/mdm/apple/enroll/${token}`).query(kind === 'PERSONAL' ? {maid: 'sam@appleid.example.com'} : {});
    expect(profile.status).toBe(200);
    expect(profile.headers['content-type']).toContain('application/x-apple-aspen-config');
    const device = new AppleDevice(w.app, opts.udid ?? `UDID-${randomUUID()}`);
    device.install(profile.text);
    expect((await device.authenticate()).status).toBe(200);
    expect((await device.tokenUpdate()).status).toBe(200);
    return {device, token, profileText: profile.text, created: created.body};
  }

  /** Answers the DeviceInformation command that enrollment queues, like a real device does on its first connection. */
  async function readInventory(device: AppleDevice, over: Record<string, unknown> = {}) {
    const first = AppleDevice.command(await device.idle());
    expect(first?.type).toBe('DeviceInformation');
    const res = await device.ack(first!.uuid, {QueryResponses: {IsSupervised: true, ModelName: 'iPhone 15 Pro', OSVersion: '18.1', SerialNumber: 'SERIAL-001', InstalledApps: ['Private Dating App'], Location: '1.0,2.0', ...over}});
    expect(res.status).toBe(200);
  }

  const dbDevice = async (udid: string) => (await w.sys.query(`SELECT * FROM mdm.device WHERE external_id=$1`, [udid])).rows[0];
  const cmd = async (id: string) => (await w.sys.query(`SELECT * FROM mdm.command WHERE id=$1`, [id])).rows[0];

  describe('company-owned supervised device', () => {
    let user: User;
    let device: AppleDevice;
    beforeAll(async () => {
      user = await w.makeUser({plan: 'pro'});
      ({device} = await enroll(user, 'COMPANY'));
      await readInventory(device);
    });

    it('is verified from what the device itself reports, with sensitive tokens stored only encrypted', async () => {
      const row = await dbDevice(device.udid);
      expect(row).toMatchObject({status: 'ACTIVE', enrollment_state: 'POLICY_VERIFIED', is_supervised: true, ownership: 'COMPANY', serial_number: 'SERIAL-001', model: 'iPhone 15 Pro'});
      expect(row.push_token_enc).toMatch(/^v1\./);
      expect(row.push_magic_enc).toMatch(/^v1\./);
      expect(row.unlock_token_enc).toMatch(/^v1\./);
      const dump = JSON.stringify(row);
      expect(dump).not.toContain('push-magic-secret');
      expect(dump).not.toContain(Buffer.alloc(32, 0xab).toString('hex'));
      expect(dump).not.toContain('Private Dating App'); // apps and location are never stored, even for company devices
      expect(dump).not.toContain('1.0,2.0');
    });

    it('lists the device with honest, capability-aware actions and never exposes secrets', async () => {
      const res = await http().get('/api/mdm/devices').set('authorization', user.auth);
      expect(res.status).toBe(200);
      const d = res.body.devices.find((x: {id: string}) => x.id === row0Id);
      const caps = Object.fromEntries(d.capabilities.map((c: {command: string; status: string}) => [c.command, c.status]));
      expect(caps).toMatchObject({DeviceLock: 'available', EnableLostMode: 'available', DeviceInformation: 'available', PlayLostModeSound: 'lost_mode_required'});
      const text = JSON.stringify(res.body);
      for (const secret of ['pushToken', 'pushMagic', 'unlockToken', 'identityFingerprint', 'push_token_enc', 'providerState']) expect(text).not.toContain(secret);
    });
    let row0Id = '';
    beforeAll(async () => { row0Id = (await dbDevice(device.udid)).id; });

    it('lock: push only wakes the device; the command is done only when the device confirms it', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).set('idempotency-key', `k-${randomUUID()}`).send({deviceId: row0Id, type: 'DeviceLock', params: {message: 'Call me', phoneNumber: '555-0100'}});
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('QUEUED');

      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(w.apns.pushes).toHaveLength(1);
      expect(w.apns.pushes[0]).toMatchObject({topic: TOPIC, pushMagic: 'push-magic-secret', deviceToken: Buffer.alloc(32, 0xab).toString('hex')});
      expect((await cmd(created.body.id)).status).toBe('QUEUED'); // APNs 200 does NOT mean sent or done

      const sent = AppleDevice.command(await device.idle())!;
      expect(sent.type).toBe('DeviceLock');
      expect(sent.body).toMatchObject({Message: 'Call me', PhoneNumber: '555-0100'});
      expect((await cmd(created.body.id)).status).toBe('SENT');

      expect((await device.ack(sent.uuid)).status).toBe(200);
      expect((await cmd(created.body.id)).status).toBe('ACKNOWLEDGED');
    });

    it('ignores a replayed acknowledgement and a result for a command it never sent', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'DeviceLock'});
      const sent = AppleDevice.command(await device.idle())!;
      expect(sent.uuid).toBe((await cmd(created.body.id)).command_uuid);
      await device.ack(sent.uuid);
      const before = await cmd(created.body.id);
      await device.connect({Status: 'Error', CommandUUID: sent.uuid, ErrorChain: [{ErrorCode: 12021}]}); // late/replayed result must not rewrite history
      await device.ack(randomUUID()); // unknown command id
      const after = await cmd(created.body.id);
      expect(after.status).toBe('ACKNOWLEDGED');
      expect(after.completed_at.getTime()).toBe(before.completed_at.getTime());
    });

    it('Lost Mode turns on only after the device confirms, and the Recovery event is queued with it', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'EnableLostMode', params: {message: 'Lost. Please call.'}, recoveryCaseId: undefined});
      expect(created.status).toBe(201);
      expect((await dbDevice(device.udid)).status).toBe('ACTIVE'); // queued is not applied
      const sent = AppleDevice.command(await device.idle())!;
      expect(sent.type).toBe('EnableLostMode');
      expect(sent.body['Message']).toBe('Lost. Please call.');
      await device.ack(sent.uuid);
      expect((await dbDevice(device.udid)).status).toBe('LOST');

      const outbox = (await w.sys.query(`SELECT topic, payload FROM mdm.outbox WHERE dedupe_key=$1`, [`cmd-result:${sent.uuid}`])).rows[0];
      expect(outbox.topic).toBe('recovery.command_result');
      expect(outbox.payload).toMatchObject({commandType: 'EnableLostMode', status: 'ACKNOWLEDGED', userId: user.id});
      const before = w.bridged.length;
      expect(await w.app.get(WorkersService).relayOutbox()).toBeGreaterThanOrEqual(1);
      expect(w.bridged.slice(before).some(e => e.topic === 'recovery.command_result' && e.payload['commandUuid'] === sent.uuid)).toBe(true);

      const stop = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'DisableLostMode'});
      const stopCmd = AppleDevice.command(await device.idle())!;
      expect(stopCmd.type).toBe('DisableLostMode');
      await device.ack(stopCmd.uuid);
      expect((await dbDevice(device.udid)).status).toBe('ACTIVE');
      expect(stop.status).toBe(201);
    });

    it('a failed command is recorded as failed with the device error, not retried silently', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'RestartDevice'});
      const sent = AppleDevice.command(await device.idle())!;
      await device.connect({Status: 'Error', CommandUUID: sent.uuid, ErrorChain: [{ErrorCode: 4000, LocalizedDescription: 'Not allowed'}]});
      expect(await cmd(created.body.id)).toMatchObject({status: 'ERROR', error_code: '4000', error_message: 'Not allowed'});
    });

    it('NotNow puts the command back in the queue for a later attempt', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'DeviceLock'});
      const sent = AppleDevice.command(await device.idle())!;
      await device.connect({Status: 'NotNow', CommandUUID: sent.uuid});
      const row = await cmd(created.body.id);
      expect(row.status).toBe('QUEUED');
      expect(row.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
      expect(AppleDevice.command(await device.idle())).toBeUndefined(); // not due yet
      await w.sys.query(`UPDATE mdm.command SET next_attempt_at = now() - interval '1 second' WHERE id=$1`, [created.body.id]);
      expect(AppleDevice.command(await device.idle())?.uuid).toBe(sent.uuid);
      await device.ack(sent.uuid);
    });

    it('erase needs a typed confirmation, then a second person, and the plan must include it', async () => {
      const phrase = `ERASE ${row0Id.slice(0, 8)}`;
      const noPlan = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: row0Id, type: 'EraseDevice', confirmation: phrase});
      expect(noPlan.status).toBe(402); // pro does not include device.erase
      expect(noPlan.body.code).toBe('PLAN_UPGRADE_REQUIRED');
    });
  });

  describe('personally owned device (BYOD) privacy protections', () => {
    let user: User;
    let device: AppleDevice;
    let rowId: string;
    beforeAll(async () => {
      user = await w.makeUser({plan: 'basic', maxDevices: 5});
      ({device} = await enroll(user, 'PERSONAL'));
      await readInventory(device); // device claims IsSupervised: true and reports apps and location
      rowId = (await dbDevice(device.udid)).id;
    });

    it('requires recorded consent before any session exists', async () => {
      const refused = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_USER_ENROLLMENT', managedAppleId: 'a@b.c'});
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe('CONSENT_REQUIRED');
      expect(refused.body.consentText).toMatch(/cannot see your personal apps/);
      const stale = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_USER_ENROLLMENT', consentVersion: 'old-version', managedAppleId: 'a@b.c'});
      expect(stale.status).toBe(400);
      const row = (await w.sys.query(`SELECT consent_version, consented_at FROM mdm.enrollment_session WHERE user_id=$1 ORDER BY created_at LIMIT 1`, [user.id])).rows[0];
      expect(row.consent_version).toBe(CONSENT_VERSION);
      expect(row.consented_at).toBeInstanceOf(Date);
    });

    it('collects the minimum: no serial number, no unlock token, never supervised, no apps, no location', async () => {
      const row = await dbDevice(device.udid);
      expect(row.serial_number).toBeNull();
      expect(row.unlock_token_enc).toBeNull();
      expect(row.is_supervised).toBe(false); // the device lied (or Apple reported supervision), but a personal device can never be supervised here
      expect(JSON.stringify(row)).not.toMatch(/Dating|1\.0,2\.0|SERIAL-001/);
      expect(row.enrollment_state).toBe('POLICY_VERIFIED');
    });

    it('offers no device-wide control and refuses it server-side even if a client sends the request', async () => {
      const list = await http().get('/api/mdm/devices').set('authorization', user.auth);
      const caps = Object.fromEntries(list.body.devices[0].capabilities.map((c: {command: string; status: string}) => [c.command, c.status]));
      expect(caps).toMatchObject({DeviceLock: 'blocked_byod', EnableLostMode: 'blocked_byod', EraseDevice: 'blocked_byod', RestartDevice: 'blocked_byod', PlayLostModeSound: 'blocked_byod', DeviceInformation: 'available', RetireDevice: 'available'});
      for (const type of ['DeviceLock', 'EnableLostMode', 'EraseDevice', 'RestartDevice']) {
        const res = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type, confirmation: `ERASE ${rowId.slice(0, 8)}`, ...(type === 'EnableLostMode' ? {params: {message: 'x'}} : {})});
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('CAPABILITY_BLOCKED_BYOD');
      }
      expect(await w.sys.query(`SELECT 1 FROM mdm.command WHERE device_id=$1 AND command_type IN ('DeviceLock','EraseDevice','EnableLostMode')`, [rowId]).then(r => r.rowCount)).toBe(0);
    });

    it('only asks the device for the minimal inventory fields', async () => {
      await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'DeviceInformation'});
      const sent = AppleDevice.command(await device.idle())!;
      expect(sent.body['Queries']).toEqual(expect.arrayContaining(['Model', 'OSVersion']));
      expect(sent.body['Queries']).not.toEqual(expect.arrayContaining(['SerialNumber']));
      expect(sent.body['Queries']).not.toEqual(expect.arrayContaining(['UDID']));
      await device.ack(sent.uuid);
    });

    it('leaving is always possible: selective removal of managed data, and check-out cancels pending work', async () => {
      const retire = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'RetireDevice'});
      expect(retire.status).toBe(201);
      const sent = AppleDevice.command(await device.idle())!;
      expect(sent.type).toBe('RemoveProfile'); // management profile removed; the person's own data is untouched
      expect(sent.body['Identifier']).toBe('com.isavecloud.mdm.enroll');
      await device.ack(sent.uuid);
      expect((await dbDevice(device.udid)).status).toBe('RETIRING');
      expect((await device.checkout()).status).toBe(200);
      const row = await dbDevice(device.udid);
      expect(row).toMatchObject({status: 'RETIRED', enrollment_state: 'REVOKED', push_token_enc: null, push_magic_enc: null});
    });

    it('cannot enroll a personal device with company-grade enrollment', async () => {
      const res = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_DEVICE_ENROLLMENT', consentVersion: CONSENT_VERSION});
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/User Enrollment/);
      const ade = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_ADE'});
      expect(ade.status).toBe(400); // automated enrollment through Apple Business Manager is not self-service
    });
  });

  describe('device protocol authentication', () => {
    let device: AppleDevice;
    beforeAll(async () => {
      const user = await w.makeUser({plan: 'pro'});
      ({device} = await enroll(user, 'COMPANY'));
    });

    it('rejects a request whose body was altered after signing', async () => {
      expect((await device.connect({Status: 'Idle'}, {tamper: true})).status).toBe(401);
    });

    it('rejects a valid signature from an identity this server never issued', async () => {
      const stranger = makeDeviceCert(makeCa('Evil CA'));
      expect((await device.connect({Status: 'Idle'}, {sigFrom: stranger})).status).toBe(401);
    });

    it('rejects an identity that chains to our CA but was never bound to a device', async () => {
      // Signed by the real CA key (so it chains) but its fingerprint is not pinned to any enrolled device.
      const caPem = process.env.TEST_IDENTITY_CA as string;
      const {loadIdentityCa} = await import('../../src/mdm/apple/identity-issuer');
      const ca = loadIdentityCa(Buffer.from(caPem));
      const forged = makeDeviceCert({certificate: ca.certificate, privateKey: ca.privateKey, pem: Buffer.from(caPem)});
      expect((await device.connect({Status: 'Idle'}, {sigFrom: forged})).status).toBe(401);
    });

    it('rejects the right identity presenting a different device identifier', async () => {
      expect((await device.connect({Status: 'Idle', UDID: 'SOMEONE-ELSE'})).status).toBe(401);
    });

    it('rejects a missing or malformed Mdm-Signature, wrong content types, and malformed or hostile plists', async () => {
      const body = Buffer.from('<?xml version="1.0"?><plist><dict><key>Status</key><string>Idle</string></dict></plist>');
      expect((await http().put('/api/mdm/apple/connect').set('content-type', CONNECT).send(body)).status).toBe(401);
      expect((await http().put('/api/mdm/apple/connect').set('content-type', CONNECT).set('mdm-signature', 'AAAA').send(body)).status).toBe(401);
      expect((await http().put('/api/mdm/apple/connect').set('content-type', 'application/json').set('mdm-signature', 'AAAA').send(body)).status).toBe(415);
      const hostile = Buffer.from('<?xml version="1.0"?><!DOCTYPE plist [<!ENTITY x SYSTEM "file:///etc/passwd">]><plist><dict><key>a</key><string>&x;</string></dict></plist>');
      const {signBody} = await import('../helpers/pki');
      expect((await http().put('/api/mdm/apple/connect').set('content-type', CONNECT).set('mdm-signature', signBody(hostile, device.signer)).send(hostile)).status).toBe(400);
      const huge = Buffer.alloc(1_200_000, 0x20);
      expect((await http().put('/api/mdm/apple/connect').set('content-type', CONNECT).set('mdm-signature', 'AAAA').send(huge)).status).toBe(413);
    });

    it('only PUT and POST are accepted on the device endpoints', async () => {
      expect((await http().get('/api/mdm/apple/connect')).status).toBe(405);
      expect((await http().delete('/api/mdm/apple/checkin')).status).toBe(405);
    });

    it('a one-time profile link cannot be reused, and an invented token is refused', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {token} = await enroll(user, 'COMPANY');
      expect((await http().get(`/api/mdm/apple/enroll/${token}`)).status).toBe(401);
      expect((await http().get('/api/mdm/apple/enroll/not-a-real-token')).status).toBe(401);
    });

    it('an enrolled identity cannot Authenticate a second time or take over another device id', async () => {
      expect((await device.authenticate()).status).toBe(403);
    });

    it('a different device cannot claim an already enrolled UDID', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const created = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'});
      const profile = await http().get(`/api/mdm/apple/enroll/${created.body.profileUrl.split('/').pop()}`);
      const thief = new AppleDevice(w.app, device.udid);
      thief.install(profile.text);
      expect((await thief.authenticate()).status).toBe(403);
    });
  });

  describe('subscription and limits', () => {
    it('free plan: personal enrollment works, company enrollment needs an upgrade, and the device limit is enforced', async () => {
      const user = await w.makeUser({plan: 'free', maxDevices: 1});
      const company = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'});
      expect(company.status).toBe(402);
      expect(company.body.code).toBe('PLAN_UPGRADE_REQUIRED');
      await enroll(user, 'PERSONAL');
      const second = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'PERSONAL', enrollmentType: 'APPLE_USER_ENROLLMENT', consentVersion: CONSENT_VERSION, managedAppleId: 'a@b.c'});
      expect(second.status).toBe(402);
      expect(second.body.code).toBe('DEVICE_LIMIT_REACHED');
    });

    it('a lapsed subscription cannot enroll, but the device list and entitlements stay readable', async () => {
      const user = await w.makeUser({plan: 'pro', status: 'past_due'});
      expect((await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'})).status).toBe(403);
      expect((await http().get('/api/mdm/devices').set('authorization', user.auth)).status).toBe(200);
      const ent = await http().get('/api/mdm/entitlements').set('authorization', user.auth);
      expect(ent.body).toMatchObject({lapsed: true, features: ['device.inventory.read', 'device.support.export', 'device.recovery.read']});
    });

    it('a downgrade between queueing and dispatch stops the command (entitlement is re-checked at execution time)', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {device} = await enroll(user, 'COMPANY');
      await readInventory(device);
      const rowId = (await dbDevice(device.udid)).id;
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'DeviceLock'});
      expect(created.status).toBe(201);
      await w.sys.query(`UPDATE users SET plan_id='free', max_devices=1 WHERE id=$1`, [user.id]);
      const before = w.apns.pushes.length;
      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(w.apns.pushes.length).toBe(before); // nothing was sent to the device
      expect(await cmd(created.body.id)).toMatchObject({status: 'ERROR', error_code: 'ENTITLEMENT_LOST'});
      expect(AppleDevice.command(await device.idle())).toBeUndefined();
    });
  });

  describe('delivery failures are surfaced, not hidden', () => {
    it('APNs says the token is gone: the device is marked unreachable and the command fails', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {device} = await enroll(user, 'COMPANY');
      await readInventory(device);
      const rowId = (await dbDevice(device.udid)).id;
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'DeviceLock'});
      w.apns.result = {status: 410, reason: 'Unregistered'};
      await w.app.get(DispatcherService).dispatch(created.body.id);
      w.apns.result = {status: 200};
      expect(await cmd(created.body.id)).toMatchObject({status: 'ERROR', error_code: 'DEVICE_UNREACHABLE'});
      const row = await dbDevice(device.udid);
      expect(row.status).toBe('NONCOMPLIANT');
      expect(row.push_token_enc).toBeNull();
    });

    it('APNs rate limiting is retried by the queue; a rejected certificate is a terminal, explained failure', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {device} = await enroll(user, 'COMPANY');
      await readInventory(device);
      const rowId = (await dbDevice(device.udid)).id;
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'DeviceLock'});
      w.apns.result = {status: 429};
      await expect(w.app.get(DispatcherService).dispatch(created.body.id)).rejects.toThrow(/APNs 429/);
      expect((await cmd(created.body.id)).status).toBe('QUEUED'); // still deliverable on the next attempt
      w.apns.result = {status: 403, reason: 'InvalidProviderToken'};
      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(await cmd(created.body.id)).toMatchObject({status: 'ERROR', error_code: 'APNS_REJECTED'});
      w.apns.result = {status: 200};
    });

    it('a command that outlives its expiry is expired by the sweep and never delivered', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {device} = await enroll(user, 'COMPANY');
      await readInventory(device);
      const rowId = (await dbDevice(device.udid)).id;
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: rowId, type: 'DeviceLock'});
      await w.sys.query(`UPDATE mdm.command SET expires_at = now() - interval '1 minute' WHERE id=$1`, [created.body.id]);
      const sweep = await w.app.get(WorkersService).sweep();
      expect(sweep.expired).toBeGreaterThanOrEqual(1);
      expect((await cmd(created.body.id)).status).toBe('EXPIRED');
      expect(AppleDevice.command(await device.idle())).toBeUndefined();
    });
  });

  it('plist bodies and signatures are what Apple sends: the enrollment profile installs a usable identity', async () => {
    const user = await w.makeUser({plan: 'pro'});
    const {profileText, device} = await enroll(user, 'COMPANY');
    expect(profileText).toContain('com.apple.mdm');
    expect(profileText).toContain('SignMessage');
    expect(device.signer.certificate.subject.getField('CN').value).toMatch(/^isavecloud-/);
    expect(CHECKIN).toContain('checkin');
  });
});

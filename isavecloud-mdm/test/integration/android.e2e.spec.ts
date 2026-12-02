import request from 'supertest';
import {randomUUID} from 'crypto';
import type {AmapiDevice} from '../../src/mdm/android/amapi.port';
import {AndroidEventLeaseService} from '../../src/mdm/android/android-event-lease.service';
import {CONSENT_VERSION} from '../../src/mdm/apple/enrollment-profile';
import {DispatcherService} from '../../src/mdm/commands/dispatcher.service';
import {WorkersService} from '../../src/mdm/workers/workers.service';
import {buildWorld, World} from '../helpers/world';

jest.setTimeout(120_000);


describe('Android Enterprise end to end (real PostgreSQL, fake Android Management API)', () => {
  let w: World;
  const http = () => request(w.app.getHttpServer());
  beforeAll(async () => { w = await buildWorld(); });
  afterAll(async () => w.close());

  type User = Awaited<ReturnType<World['makeUser']>>;
  const enterprises = new Map<string, string>(); // user id -> the Google enterprise bound to that account

  const push = (data: unknown, attributes: Record<string, string>, messageId = randomUUID(), auth = 'Bearer google-ok') =>
    http().post('/api/mdm/android/events').set('authorization', auth).send({message: {messageId, attributes, data: Buffer.from(JSON.stringify(data)).toString('base64')}, subscription: 'projects/p/subscriptions/s'});

  async function bind(user: User) {
    const res = await http().post('/api/mdm/android/enterprise/complete').set('authorization', user.auth).send({signupUrlName: 'signupUrls/1', enterpriseToken: 'tok'});
    expect(res.status).toBe(201);
    enterprises.set(user.id, res.body.enterpriseName);
  }

  /** Creates the enrollment, then plays the provider: a device appears carrying the enrollment session id. */
  async function enroll(user: User, kind: 'COMPANY' | 'PERSONAL', name: string, remote: Partial<AmapiDevice> = {}) {
    const body = kind === 'COMPANY' ? {ownership: 'COMPANY', enrollmentType: 'ANDROID_FULLY_MANAGED'} : {ownership: 'PERSONAL', enrollmentType: 'ANDROID_WORK_PROFILE', consentVersion: CONSENT_VERSION};
    const created = await http().post('/api/mdm/android/enrollments').set('authorization', user.auth).send(body);
    expect(created.status).toBe(201);
    const issued = w.amapi.tokens[w.amapi.tokens.length - 1];
    const device: AmapiDevice = {
      name: `${enterprises.get(user.id)}/devices/${name}`, state: 'ACTIVE', managementMode: kind === 'COMPANY' ? 'DEVICE_OWNER' : 'PROFILE_OWNER', ownership: kind === 'COMPANY' ? 'COMPANY_OWNED' : 'PERSONALLY_OWNED',
      enrollmentTokenData: issued.additionalData, policyName: issued.policyName, appliedPolicyName: issued.policyName, appliedPolicyVersion: '1', policyCompliant: true, securityPosture: {devicePosture: 'SECURE'}, lastStatusReportTime: new Date().toISOString(),
      hardwareInfo: {model: 'Pixel 9', manufacturer: 'Google', serialNumber: 'ANDROID-SERIAL-9'}, softwareInfo: {androidVersion: '15'}, ...remote,
    };
    w.amapi.devices.set(device.name, device);
    return {created: created.body, issued, device};
  }
  const row = async (name: string) => (await w.sys.query(`SELECT * FROM mdm.device WHERE external_id LIKE $1`, [`%/devices/${name}`])).rows[0];
  const cmd = async (id: string) => (await w.sys.query(`SELECT * FROM mdm.command WHERE id=$1`, [id])).rows[0];

  describe('company-owned fully managed device', () => {
    let user: User;
    let remote: AmapiDevice;
    let deviceId: string;
    beforeAll(async () => {
      user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const e = await enroll(user, 'COMPANY', 'company-1');
      remote = e.device;
      expect(e.issued.allowPersonalUsage).toBe('PERSONAL_USAGE_DISALLOWED');
      expect(w.amapi.policies['isavecloud-fully-managed']).toMatchObject({factoryResetDisabled: true});
      expect(e.created.qrCode).toContain('PROVISIONING');
      expect((await push({...remote, state: 'PROVISIONING'}, {notificationType: 'ENROLLMENT'})).status).toBe(204);
    });

    it('a device appears as provisioning, then becomes owner-verified and policy-verified only from provider readback', async () => {
      expect(await row('company-1')).toMatchObject({status: 'ENROLLING', enrollment_state: 'PROVISIONING_PENDING', ownership: 'COMPANY'});
      // The provider reports the device owner but the policy has not been applied yet.
      await push({...remote, appliedPolicyName: undefined}, {notificationType: 'STATUS_REPORT'});
      expect(await row('company-1')).toMatchObject({status: 'ACTIVE', enrollment_state: 'POLICY_PENDING'});
      // Full readback: device owner, policy applied, compliant.
      await push(remote, {notificationType: 'STATUS_REPORT'});
      const verified = await row('company-1');
      expect(verified).toMatchObject({status: 'ACTIVE', enrollment_state: 'POLICY_VERIFIED', serial_number: 'ANDROID-SERIAL-9', model: 'Pixel 9'});
      deviceId = verified.id;
      // The platform hears that the device owner is verified, so the main product can show it.
      const trust = (await w.sys.query(`SELECT payload FROM mdm.outbox WHERE topic='device.trust' AND payload->>'deviceId'=$1 ORDER BY created_at`, [deviceId])).rows.map(r => r.payload);
      expect(trust.some(p => p.enrollmentState === 'POLICY_VERIFIED' && p.deviceOwnerVerified === true)).toBe(true);
      // Intermediate states are reported too, and never claim the owner is verified before the policy readback says so.
      expect(trust.some(p => p.enrollmentState === 'POLICY_PENDING' && p.deviceOwnerVerified === false)).toBe(true);
    });

    it('stores only a minimal safe slice of the provider resource', async () => {
      await push({...remote, networkInfo: {imei: '353111111111111'}, applicationReports: [{packageName: 'dating.app'}], lastKnownLocation: {latitude: 1, longitude: 2}, userName: 'enterprises/E/users/9'} as AmapiDevice, {notificationType: 'STATUS_REPORT'});
      const dump = JSON.stringify(await row('company-1'));
      expect(dump).not.toMatch(/353111111111111|dating\.app|latitude|enterprises\/E\/users/);
      expect((await row('company-1')).provider_state).toMatchObject({managementMode: 'DEVICE_OWNER', policyCompliant: true});
    });

    it('lock: SENT when the provider accepts it, ACKNOWLEDGED only when the operation completes', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'DeviceLock'});
      expect(created.status).toBe(201);
      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(w.amapi.issued.at(-1)).toMatchObject({device: remote.name, type: 'LOCK'});
      const sent = await cmd(created.body.id);
      expect(sent.status).toBe('SENT');
      expect(sent.provider_operation).toContain('/operations/');
      await push({name: sent.provider_operation, done: true}, {notificationType: 'COMMAND'});
      expect((await cmd(created.body.id)).status).toBe('ACKNOWLEDGED');
    });

    it('metrics: the acknowledged lock is counted once the provider confirmed it, and the scrape endpoint is authenticated', async () => {
      const original = process.env.MDM_METRICS_TOKEN;
      process.env.MDM_METRICS_TOKEN = 'm'.repeat(40);
      try {
        const counted = async () => {
          const res = await http().get('/api/mdm/ops/metrics').set('authorization', `Bearer ${'m'.repeat(40)}`);
          expect(res.status).toBe(200);
          const hit = /isavecloud_mdm_command_results_total\{platform="ANDROID",command="DeviceLock",outcome="ACKNOWLEDGED"\} (\d+)/.exec(res.text);
          return {text: res.text, value: hit ? Number(hit[1]) : 0};
        };
        const before = await counted();
        const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'DeviceLock'});
        await w.app.get(DispatcherService).dispatch(created.body.id);
        expect((await counted()).value).toBe(before.value); // SENT is not a result: nothing is counted yet
        const sent = await cmd(created.body.id);
        await push({name: sent.provider_operation, done: true}, {notificationType: 'COMMAND'});
        const after = await counted();
        expect(after.value).toBe(before.value + 1);
        await push({name: sent.provider_operation, done: true}, {notificationType: 'COMMAND'}); // a replayed result must not count twice
        expect((await counted()).value).toBe(before.value + 1);
        expect(after.text).not.toContain(deviceId); // no identifiers in the exposition
        expect((await http().get('/api/mdm/ops/metrics')).status).toBe(401);
        expect((await http().get('/api/mdm/ops/metrics').set('authorization', 'Bearer wrong')).status).toBe(401);
        expect((await http().get('/api/mdm/ops/metrics').set('authorization', user.auth)).status).toBe(401); // a platform user token is not the metrics token
      } finally {
        if (original === undefined) delete process.env.MDM_METRICS_TOKEN; else process.env.MDM_METRICS_TOKEN = original;
      }
    });

    it('Lost Mode maps to START_LOST_MODE with the owner\'s message, and the device is LOST only after the provider confirms', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'EnableLostMode', params: {message: 'Lost - call me', phoneNumber: '555-0100'}});
      await w.app.get(DispatcherService).dispatch(created.body.id);
      const call = w.amapi.issued.at(-1)!;
      expect(call.type).toBe('START_LOST_MODE');
      expect(JSON.stringify(call.params)).toContain('Lost - call me');
      expect(JSON.stringify(call.params)).toContain('555-0100');
      expect((await row('company-1')).status).toBe('ACTIVE');
      await push({name: (await cmd(created.body.id)).provider_operation, done: true}, {notificationType: 'COMMAND'});
      expect((await row('company-1')).status).toBe('LOST');
      const stop = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'DisableLostMode'});
      await w.app.get(DispatcherService).dispatch(stop.body.id);
      expect(w.amapi.issued.at(-1)?.type).toBe('STOP_LOST_MODE');
      await push({name: (await cmd(stop.body.id)).provider_operation, done: true}, {notificationType: 'COMMAND'});
      expect((await row('company-1')).status).toBe('ACTIVE');
    });

    it('a provider-side failure is recorded as a failure', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'RestartDevice'});
      await w.app.get(DispatcherService).dispatch(created.body.id);
      await push({name: (await cmd(created.body.id)).provider_operation, done: true, error: {code: 9, message: 'Device offline'}}, {notificationType: 'COMMAND'});
      expect(await cmd(created.body.id)).toMatchObject({status: 'ERROR', error_code: '9', error_message: 'Device offline'});
    });

    it('the poller completes an operation whose notification never arrived', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'DeviceLock'});
      await w.app.get(DispatcherService).dispatch(created.body.id);
      const op = (await cmd(created.body.id)).provider_operation as string;
      w.amapi.operations.set(op, {name: op, done: true});
      await w.app.get(WorkersService).sweep();
      expect((await cmd(created.body.id)).status).toBe('ACKNOWLEDGED');
    });

    it('erase needs a typed confirmation, a different approver with a fresh step-up, and only then reaches the provider', async () => {
      const phrase = `ERASE ${deviceId.slice(0, 8)}`;
      const noPhrase = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'EraseDevice'});
      expect(noPhrase.status).toBe(409);
      expect(noPhrase.body.code).toBe('CONFIRMATION_REQUIRED');

      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'EraseDevice', confirmation: phrase});
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('AWAITING_APPROVAL');
      expect((await w.app.get(DispatcherService).dispatch(created.body.id), w.amapi.deleted)).toHaveLength(0); // not approved: nothing is sent

      const self = await http().post(`/api/mdm/commands/${created.body.id}/approval`).set('authorization', user.auth).send({approved: true});
      expect(self.status).toBe(403);
      expect(self.body.code).toBe('SELF_APPROVAL');

      const stranger = await w.makeUser({plan: 'enterprise'});
      const notMember = await http().post(`/api/mdm/commands/${created.body.id}/approval`).set('authorization', stranger.auth).set('x-mdm-tenant', (await w.sys.query(`SELECT tenant_id FROM mdm.device WHERE id=$1`, [deviceId])).rows[0].tenant_id).send({approved: true});
      expect(notMember.status).toBe(403); // not a member of this account

      const add = await http().post('/api/mdm/members').set('authorization', user.auth).send({email: `${stranger.id}@test.invalid`});
      expect(add.status).toBe(201);
      const tenant = (await w.sys.query(`SELECT tenant_id FROM mdm.device WHERE id=$1`, [deviceId])).rows[0].tenant_id;

      await stranger.setStepUp(false);
      const noStepUp = await http().post(`/api/mdm/commands/${created.body.id}/approval`).set('authorization', stranger.auth).set('x-mdm-tenant', tenant).send({approved: true});
      expect(noStepUp.status).toBe(403);
      expect(noStepUp.body.code).toBe('STEP_UP_REQUIRED');
      await stranger.setStepUp(true);

      const pending = await http().get('/api/mdm/commands/pending-approval').set('authorization', stranger.auth).set('x-mdm-tenant', tenant);
      expect(pending.body.commands.map((c: {id: string}) => c.id)).toContain(created.body.id);

      const approved = await http().post(`/api/mdm/commands/${created.body.id}/approval`).set('authorization', stranger.auth).set('x-mdm-tenant', tenant).send({approved: true});
      expect(approved.status).toBe(201);
      expect(approved.body.status).toBe('QUEUED');
      // The approver can act on the approval, but cannot see or command the owner's devices.
      expect((await http().get('/api/mdm/devices').set('authorization', stranger.auth).set('x-mdm-tenant', tenant)).body.devices).toHaveLength(0);

      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(w.amapi.deleted).toEqual([{device: remote.name, flags: []}]);
      expect((await cmd(created.body.id)).status).toBe('SENT');
    });
  });

  describe('personally owned work-profile device (BYOD)', () => {
    let user: User;
    let deviceId: string;
    beforeAll(async () => {
      user = await w.makeUser({plan: 'basic', maxDevices: 5});
      await bind(user);
    });

    it('requires consent, uses a work-profile policy that leaves the personal side alone, and allows personal use', async () => {
      const refused = await http().post('/api/mdm/android/enrollments').set('authorization', user.auth).send({ownership: 'PERSONAL', enrollmentType: 'ANDROID_WORK_PROFILE'});
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe('CONSENT_REQUIRED');
      const e = await enroll(user, 'PERSONAL', 'byod-1');
      expect(e.issued.allowPersonalUsage).toBe('PERSONAL_USAGE_ALLOWED');
      const policy = w.amapi.policies['isavecloud-work-profile'];
      expect(policy).not.toHaveProperty('factoryResetDisabled');
      expect(JSON.stringify(policy)).toContain('SCOPE_PROFILE');
      await push(e.device, {notificationType: 'ENROLLMENT'});
      const verified = await row('byod-1');
      deviceId = verified.id;
      expect(verified).toMatchObject({enrollment_state: 'POLICY_VERIFIED', ownership: 'PERSONAL', is_supervised: false});
      expect(verified.serial_number).toBeNull(); // the provider reported one; a personal device's is never stored
    });

    it('offers and accepts no device-wide control', async () => {
      const list = await http().get('/api/mdm/devices').set('authorization', user.auth);
      const caps = Object.fromEntries(list.body.devices[0].capabilities.map((c: {command: string; status: string}) => [c.command, c.status]));
      expect(caps).toMatchObject({DeviceLock: 'blocked_byod', EnableLostMode: 'blocked_byod', EraseDevice: 'blocked_byod', RestartDevice: 'blocked_byod', RetireDevice: 'available'});
      for (const type of ['DeviceLock', 'EnableLostMode', 'EraseDevice', 'RestartDevice']) {
        const res = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type, confirmation: `ERASE ${deviceId.slice(0, 8)}`, ...(type === 'EnableLostMode' ? {params: {message: 'x'}} : {})});
        expect(res.status).toBe(409);
      }
      expect(w.amapi.issued.filter(i => i.device.endsWith('/devices/byod-1'))).toHaveLength(0);
    });

    it('"Remove work data" deletes only the work profile, never a full wipe', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId, type: 'RetireDevice'});
      expect(created.status).toBe(201);
      await w.app.get(DispatcherService).dispatch(created.body.id);
      const byodName = (await row('byod-1')).external_id as string;
      expect(w.amapi.deleted.at(-1)).toEqual({device: byodName, flags: []});
      await push({...(await w.amapi.getDevice(byodName)), state: 'DELETED'}, {notificationType: 'STATUS_REPORT'});
      expect(await row('byod-1')).toMatchObject({status: 'RETIRED', enrollment_state: 'REVOKED'});
    });
  });

  describe('what the provider reports must match what was chosen', () => {
    it('a company claim on a device the provider says is personally owned is blocked, audited and shows no actions', async () => {
      const user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const e = await enroll(user, 'COMPANY', 'liar-1', {ownership: 'PERSONALLY_OWNED'});
      await push(e.device, {notificationType: 'ENROLLMENT'});
      const r = await row('liar-1');
      expect(r).toMatchObject({status: 'BLOCKED', enrollment_state: 'DEGRADED'});
      const audit = (await w.sys.query(`SELECT reason FROM mdm.audit_event WHERE device_id=$1 AND action='android.state_mismatch'`, [r.id])).rows;
      expect(audit[0].reason).toMatch(/Expected ownership COMPANY_OWNED/);
      const res = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: r.id, type: 'DeviceLock'});
      expect(res.status).toBe(409);
    });

    it('a "fully managed" claim on a device that only has a work profile is blocked', async () => {
      const user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const e = await enroll(user, 'COMPANY', 'mode-1', {managementMode: 'PROFILE_OWNER'});
      await push(e.device, {notificationType: 'ENROLLMENT'});
      expect(await row('mode-1')).toMatchObject({status: 'BLOCKED', enrollment_state: 'DEGRADED'});
    });

    it('a device that appears with no valid enrollment session is ignored and audited', async () => {
      const user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const before = (await w.sys.query(`SELECT count(*)::int n FROM mdm.device`)).rows[0].n;
      await push({name: `${enterprises.get(user.id)}/devices/ghost-1`, state: 'ACTIVE', managementMode: 'DEVICE_OWNER', ownership: 'COMPANY_OWNED', enrollmentTokenData: randomUUID()}, {notificationType: 'ENROLLMENT'});
      expect((await w.sys.query(`SELECT count(*)::int n FROM mdm.device`)).rows[0].n).toBe(before);
      expect(await row('ghost-1')).toBeUndefined();
    });

    it('an enrollment session cannot be used twice', async () => {
      const user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const e = await enroll(user, 'COMPANY', 'once-1');
      await push(e.device, {notificationType: 'ENROLLMENT'});
      const clone = {...e.device, name: `${enterprises.get(user.id)}/devices/once-2`};
      await push(clone, {notificationType: 'ENROLLMENT'});
      expect(await row('once-1')).toBeDefined();
      expect(await row('once-2')).toBeUndefined();
    });
  });

  describe('Pub/Sub push endpoint', () => {
    it('serializes concurrent claims, recovers an expired lease, and fences the stale worker', async () => {
      const leases = w.app.get(AndroidEventLeaseService);
      const eventId = `lease-${randomUUID()}`;
      const [first, concurrent] = await Promise.all([
        leases.claim(eventId, 'STATUS_REPORT', 'integration-worker-a'),
        leases.claim(eventId, 'STATUS_REPORT', 'integration-worker-b'),
      ]);
      expect([first.state, concurrent.state].sort()).toEqual(['BUSY', 'CLAIMED']);
      const winner = first.state === 'CLAIMED' ? first : concurrent;
      expect(winner.state).toBe('CLAIMED');
      if (winner.state !== 'CLAIMED') throw new Error('Expected one worker to hold the event lease');
      const stale = winner.lease;
      const beforeRenewal = (await w.sys.query(`SELECT lease_expires_at FROM mdm.provider_event WHERE id=$1`, [eventId])).rows[0].lease_expires_at as Date;
      expect(await leases.renew(stale)).toBe(true);
      const afterRenewal = (await w.sys.query(`SELECT lease_expires_at FROM mdm.provider_event WHERE id=$1`, [eventId])).rows[0].lease_expires_at as Date;
      expect(afterRenewal.getTime()).toBeGreaterThan(beforeRenewal.getTime());

      await w.sys.query(`UPDATE mdm.provider_event SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1`, [eventId]);
      const recovered = await leases.claim(eventId, 'STATUS_REPORT', 'integration-worker-c');
      expect(recovered.state).toBe('CLAIMED');
      if (recovered.state !== 'CLAIMED') throw new Error('Expired lease was not recovered');
      await expect(leases.complete(stale)).rejects.toThrow(/LEASE_LOST/);
      await w.sys.query(`UPDATE mdm.provider_event SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1`, [eventId]);
      expect(await leases.recoverExpired()).toBe(1);
      expect((await w.sys.query(`SELECT status, last_error_code FROM mdm.provider_event WHERE id=$1`, [eventId])).rows[0]).toMatchObject({status: 'RETRY', last_error_code: 'LEASE_EXPIRED'});
      const finalClaim = await leases.claim(eventId, 'STATUS_REPORT', 'integration-worker-d');
      expect(finalClaim.state).toBe('CLAIMED');
      if (finalClaim.state !== 'CLAIMED') throw new Error('Recovered event could not be reclaimed');
      const fenceUser = await w.makeUser();
      await http().get('/api/mdm/devices').set('authorization', fenceUser.auth);
      const tenant = (await w.sys.query(`SELECT id, name FROM mdm.tenant WHERE organization_id=$1`, [fenceUser.id])).rows[0];
      const originalTenantName = tenant.name as string;
      await expect(w.prisma.asTenantWithEventLease(tenant.id, finalClaim.lease, async tx => {
        await tx.mdmTenant.update({where: {id: tenant.id}, data: {name: 'MUST_ROLL_BACK'}});
        await tx.$executeRaw`SELECT set_config('app.system', 'on', true)`;
        await tx.$executeRaw`UPDATE mdm.provider_event SET lease_expires_at = clock_timestamp() - INTERVAL '1 second' WHERE id = ${eventId}`;
      })).rejects.toThrow(/LEASE_LOST_BEFORE_COMMIT/);
      expect((await w.sys.query(`SELECT name FROM mdm.tenant WHERE id=$1`, [tenant.id])).rows[0].name).toBe(originalTenantName);
      await leases.complete(finalClaim.lease);
      expect((await leases.claim(eventId, 'STATUS_REPORT', 'integration-worker-e')).state).toBe('PROCESSED');
    });

    it('backs off retries, rejects early redelivery, and dead-letters after the attempt limit', async () => {
      const leases = w.app.get(AndroidEventLeaseService);
      const eventId = `retry-${randomUUID()}`;
      const first = await leases.claim(eventId, 'STATUS_REPORT', 'retry-worker-a');
      expect(first.state).toBe('CLAIMED');
      if (first.state !== 'CLAIMED') throw new Error('Expected initial retry event claim');
      expect(await leases.fail(first.lease, new Error('temporary provider error'), true)).toBe('RETRY');
      const row = (await w.sys.query(`SELECT status, next_attempt_at > clock_timestamp() AS future FROM mdm.provider_event WHERE id=$1`, [eventId])).rows[0];
      expect(row).toMatchObject({status: 'RETRY', future: true});
      expect((await leases.claim(eventId, 'STATUS_REPORT', 'retry-worker-b')).state).toBe('RETRY_LATER');

      await w.sys.query(`UPDATE mdm.provider_event SET attempt_count=max_attempts-1, next_attempt_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1`, [eventId]);
      const last = await leases.claim(eventId, 'STATUS_REPORT', 'retry-worker-c');
      expect(last.state).toBe('CLAIMED');
      if (last.state !== 'CLAIMED') throw new Error('Expected final allowed attempt');
      expect(await leases.fail(last.lease, new Error('still failing'), true)).toBe('DEAD_LETTER');
      expect((await w.sys.query(`SELECT status, attempt_count FROM mdm.provider_event WHERE id=$1`, [eventId])).rows[0]).toMatchObject({status: 'DEAD_LETTER', attempt_count: 8});
      expect((await leases.claim(eventId, 'STATUS_REPORT', 'retry-worker-d')).state).toBe('DEAD_LETTER');
    });

    it('rejects missing or invalid push credentials and malformed messages', async () => {
      const body = {message: {messageId: randomUUID(), data: Buffer.from('{}').toString('base64'), attributes: {}}};
      expect((await http().post('/api/mdm/android/events').send(body)).status).toBe(401);
      expect((await http().post('/api/mdm/android/events').set('authorization', 'Bearer forged').send(body)).status).toBe(401);
      expect((await http().post('/api/mdm/android/events').set('authorization', 'Bearer google-ok').send({message: {}})).status).toBe(400);
      expect((await http().post('/api/mdm/android/events').set('authorization', 'Bearer google-ok').send({message: {messageId: 'x', data: 'not-json-%%'}})).status).toBe(400);
    });

    it('a user session token is not a push credential', async () => {
      const user = await w.makeUser();
      const res = await http().post('/api/mdm/android/events').set('authorization', user.auth).send({message: {messageId: randomUUID(), data: Buffer.from('{}').toString('base64')}});
      expect(res.status).toBe(401);
    });

    it('is idempotent: a redelivered message changes nothing the second time', async () => {
      const user = await w.makeUser({plan: 'enterprise', maxDevices: null});
      await bind(user);
      const e = await enroll(user, 'COMPANY', 'dup-1');
      const messageId = randomUUID();
      await push(e.device, {notificationType: 'ENROLLMENT'}, messageId);
      const first = await row('dup-1');
      await w.sys.query(`UPDATE mdm.device SET model='manual-edit' WHERE id=$1`, [first.id]);
      expect((await push(e.device, {notificationType: 'ENROLLMENT'}, messageId)).status).toBe(204);
      expect((await row('dup-1')).model).toBe('manual-edit'); // the duplicate was skipped, not re-applied
    });
  });

  it('enterprise binding needs a recent step-up, and enrollment needs a bound enterprise', async () => {
    const user = await w.makeUser({plan: 'pro', stepUp: false});
    expect((await http().post('/api/mdm/android/enterprise/complete').set('authorization', user.auth).send({signupUrlName: 'a', enterpriseToken: 'b'})).status).toBe(403);
    await user.setStepUp(true);
    const unbound = await http().post('/api/mdm/android/enrollments').set('authorization', user.auth).send({ownership: 'COMPANY', enrollmentType: 'ANDROID_FULLY_MANAGED'});
    expect(unbound.status).toBe(503);
    expect(unbound.body.code).toBe('ANDROID_ENTERPRISE_NOT_BOUND');
  });
});

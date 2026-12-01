import request from 'supertest';
import {createHmac, randomUUID} from 'crypto';
import {DispatcherService} from '../../src/mdm/commands/dispatcher.service';
import {AppleDevice} from '../helpers/apple-device';
import {CONSENT_VERSION} from '../../src/mdm/apple/enrollment-profile';
import {buildWorld, JWT_SECRET, World} from '../helpers/world';

jest.setTimeout(120_000);

describe('security: authentication, tenant isolation, object-level authorization, abuse cases', () => {
  let w: World;
  const http = () => request(w.app.getHttpServer());
  beforeAll(async () => { w = await buildWorld(); });
  afterAll(async () => w.close());

  type User = Awaited<ReturnType<World['makeUser']>>;

  /** A verified company iPhone owned by `user`, ready for commands. */
  async function verifiedDevice(user: User) {
    const created = await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'});
    const profile = await http().get(`/api/mdm/apple/enroll/${created.body.profileUrl.split('/').pop()}`);
    const device = new AppleDevice(w.app, `UDID-${randomUUID()}`);
    device.install(profile.text);
    await device.authenticate();
    await device.tokenUpdate();
    const first = AppleDevice.command(await device.idle())!;
    await device.ack(first.uuid, {QueryResponses: {IsSupervised: true, ModelName: 'iPhone', OSVersion: '18.1', SerialNumber: 'S1'}});
    const id = (await w.sys.query(`SELECT id FROM mdm.device WHERE external_id=$1`, [device.udid])).rows[0].id as string;
    return {device, id};
  }

  describe('authentication on the user API', () => {
    const paths: [string, string][] = [['get', '/api/mdm/devices'], ['get', '/api/mdm/entitlements'], ['get', '/api/mdm/commands'], ['post', '/api/mdm/commands'], ['get', '/api/mdm/members'], ['post', '/api/mdm/enrollments/apple'], ['post', '/api/mdm/android/enrollments']];

    it.each(paths)('%s %s refuses a request with no token', async (method, path) => {
      const res = await (http() as unknown as Record<string, (p: string) => request.Test>)[method](path).send({});
      expect(res.status).toBe(401);
    });

    it('refuses garbage, a token signed with another secret, an expired token and a tampered payload', async () => {
      const sign = (payload: object, key = JWT_SECRET) => {
        const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
        return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
      };
      const user = await w.makeUser();
      const exp = Math.floor(Date.now() / 1000);
      const cases = ['Bearer garbage', `Bearer ${sign({sub: user.id, sid: user.sid, exp: exp + 600}, 'other-secret'.padEnd(40, 'z'))}`, `Bearer ${sign({sub: user.id, sid: user.sid, exp: exp - 10})}`,
        `Bearer ${Buffer.from(JSON.stringify({sub: 'admin', sid: user.sid, exp: exp + 600})).toString('base64url')}.${user.auth.split('.')[1]}`, 'Basic abc', ''];
      for (const header of cases) expect((await http().get('/api/mdm/devices').set('authorization', header)).status).toBe(401);
    });

    it('a revoked session, a deleted account and a suspended account stop working immediately', async () => {
      const revoked = await w.makeUser();
      expect((await http().get('/api/mdm/devices').set('authorization', revoked.auth)).status).toBe(200);
      await w.sys.query(`UPDATE auth_sessions SET revoked_at = now() WHERE id=$1`, [revoked.sid]);
      expect((await http().get('/api/mdm/devices').set('authorization', revoked.auth)).status).toBe(401);

      const deleted = await w.makeUser();
      await w.sys.query(`UPDATE users SET account_deleted_at = now() WHERE id=$1`, [deleted.id]);
      expect((await http().get('/api/mdm/devices').set('authorization', deleted.auth)).status).toBe(401);

      const suspended = await w.makeUser();
      await w.sys.query(`UPDATE users SET operations_suspended = true WHERE id=$1`, [suspended.id]);
      expect((await http().get('/api/mdm/devices').set('authorization', suspended.auth)).status).toBe(403);
    });

    it('a token for a session id the user does not own is refused', async () => {
      const a = await w.makeUser();
      const b = await w.makeUser();
      const body = Buffer.from(JSON.stringify({sub: a.id, sid: b.sid, exp: Math.floor(Date.now() / 1000) + 600})).toString('base64url');
      const mixed = `Bearer ${body}.${createHmac('sha256', JWT_SECRET).update(body).digest('base64url')}`;
      expect((await http().get('/api/mdm/devices').set('authorization', mixed)).status).toBe(401);
    });

    it('identity comes from the verified session only: headers and bodies that name a tenant or user are ignored', async () => {
      const a = await w.makeUser();
      const b = await w.makeUser();
      await verifiedDevice(a);
      const spoofed = await http().get('/api/mdm/devices').set('authorization', b.auth).set('x-tenant-id', 'x').set('x-user-id', a.id);
      expect(spoofed.status).toBe(200);
      expect(spoofed.body.devices).toHaveLength(0);
    });

    it('health is public but exposes no tenant data', async () => {
      const res = await http().get('/api/mdm/health');
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['credentials', 'credentialsCheckedAt', 'credentialsOk', 'deadOutbox', 'migrations', 'ok', 'service']);
    });
  });

  describe('tenant isolation and IDOR', () => {
    let alice: User;
    let bob: User;
    let aliceDevice: string;
    beforeAll(async () => {
      alice = await w.makeUser({plan: 'pro'});
      bob = await w.makeUser({plan: 'pro'});
      aliceDevice = (await verifiedDevice(alice)).id;
      await verifiedDevice(bob);
    });

    it('lists only your own devices', async () => {
      const mine = await http().get('/api/mdm/devices').set('authorization', bob.auth);
      expect(mine.body.devices).toHaveLength(1);
      expect(mine.body.devices.map((d: {id: string}) => d.id)).not.toContain(aliceDevice);
    });

    it('another account\'s device is a 404, not a 403 (its existence is not revealed)', async () => {
      expect((await http().get(`/api/mdm/devices/${aliceDevice}`).set('authorization', bob.auth)).status).toBe(404);
      expect((await http().get(`/api/mdm/devices/${randomUUID()}`).set('authorization', bob.auth)).status).toBe(404);
    });

    it('cannot send commands to, or cancel/approve commands of, another account', async () => {
      const lock = await http().post('/api/mdm/commands').set('authorization', bob.auth).send({deviceId: aliceDevice, type: 'DeviceLock'});
      expect(lock.status).toBe(404);
      const own = await http().post('/api/mdm/commands').set('authorization', alice.auth).send({deviceId: aliceDevice, type: 'DeviceLock'});
      expect(own.status).toBe(201);
      expect((await http().post(`/api/mdm/commands/${own.body.id}/cancel`).set('authorization', bob.auth)).status).toBe(404);
      expect((await http().post(`/api/mdm/commands/${own.body.id}/approval`).set('authorization', bob.auth).send({approved: true})).status).toBe(404);
      expect((await w.sys.query(`SELECT status FROM mdm.command WHERE id=$1`, [own.body.id])).rows[0].status).toBe('QUEUED');
    });

    it('cannot borrow another tenant through the tenant header without membership', async () => {
      const tenant = (await w.sys.query(`SELECT tenant_id FROM mdm.device WHERE id=$1`, [aliceDevice])).rows[0].tenant_id;
      for (const path of ['/api/mdm/devices', '/api/mdm/members', '/api/mdm/commands/pending-approval']) {
        expect((await http().get(path).set('authorization', bob.auth).set('x-mdm-tenant', tenant)).status).toBe(403);
      }
      expect((await http().get('/api/mdm/devices').set('authorization', bob.auth).set('x-mdm-tenant', 'not-a-uuid')).status).toBe(403);
    });

    it('the command list never includes another account\'s commands', async () => {
      const res = await http().get('/api/mdm/commands').set('authorization', bob.auth);
      expect(res.body.commands.every((c: {deviceId: string}) => c.deviceId !== aliceDevice)).toBe(true);
    });

    it('cannot attach a recovery case that belongs to someone else', async () => {
      const res = await http().post('/api/mdm/commands').set('authorization', alice.auth).send({deviceId: aliceDevice, type: 'DeviceLock', recoveryCaseId: `case-${randomUUID()}`});
      expect(res.status).toBe(404);
    });

    it('an approver cannot become an owner: only the owner manages members', async () => {
      const carol = await w.makeUser();
      expect((await http().post('/api/mdm/members').set('authorization', alice.auth).send({email: `${carol.id}@test.invalid`})).status).toBe(201);
      const tenant = (await w.sys.query(`SELECT tenant_id FROM mdm.device WHERE id=$1`, [aliceDevice])).rows[0].tenant_id;
      const escalate = await http().post('/api/mdm/members').set('authorization', carol.auth).set('x-mdm-tenant', tenant).send({email: `${bob.id}@test.invalid`});
      expect(escalate.status).toBe(403);
      const members = await http().get('/api/mdm/members').set('authorization', alice.auth);
      expect(members.body.members.map((m: {role: string}) => m.role).sort()).toEqual(['APPROVER', 'OWNER']);
      const owner = members.body.members.find((m: {role: string}) => m.role === 'OWNER');
      expect((await http().delete(`/api/mdm/members/${owner.id}`).set('authorization', alice.auth)).status).toBe(403);
    });
  });

  describe('step-up and high-risk commands', () => {
    it('lock, lost mode and enrollment need a recent confirmation; refreshing the device does not', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {id} = await verifiedDevice(user);
      await user.setStepUp(false);
      const lock = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
      expect(lock.status).toBe(403);
      expect(lock.body.code).toBe('STEP_UP_REQUIRED');
      expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'EnableLostMode', params: {message: 'x'}})).status).toBe(403);
      expect((await http().post('/api/mdm/enrollments/apple').set('authorization', user.auth).send({platform: 'IOS', ownership: 'COMPANY', enrollmentType: 'APPLE_DEVICE_ENROLLMENT'})).status).toBe(403);
      expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceInformation'})).status).toBe(201);
      await user.setStepUp(true);
      expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'})).status).toBe(201);
    });

    it('an open ownership dispute freezes remote commands on that device', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {id} = await verifiedDevice(user);
      const legacy = `dev_${randomUUID()}`;
      await w.sys.query(`INSERT INTO devices (id, "userId", name, type, "updatedAt") VALUES ($1,$2,'Linked','phone', now())`, [legacy, user.id]);
      await w.sys.query(`UPDATE mdm.device SET legacy_device_id=$2 WHERE id=$1`, [id, legacy]);
      const dispute = `disp_${randomUUID()}`;
      await w.sys.query(`INSERT INTO device_ownership_disputes (id, "claimantUserId", identifier_type, "existingDeviceId", status) VALUES ($1,$2,'IMEI',$3,'OPEN')`, [dispute, user.id, legacy]);
      try {
        const res = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('OWNERSHIP_DISPUTED');
        expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceInformation'})).status).toBe(201);
      } finally {
        await w.sys.query(`DELETE FROM device_ownership_disputes WHERE id=$1`, [dispute]);
        await w.sys.query(`UPDATE mdm.device SET legacy_device_id=NULL WHERE id=$1`, [id]);
        await w.sys.query(`DELETE FROM devices WHERE id=$1`, [legacy]);
      }
    });

    describe('platform command-policy parity', () => {
      async function linked(user: User) {
        const {id} = await verifiedDevice(user);
        const legacy = `dev_${randomUUID()}`;
        await w.sys.query(`INSERT INTO devices (id, "userId", name, type, "updatedAt") VALUES ($1,$2,'Linked','phone', now())`, [legacy, user.id]);
        await w.sys.query(`UPDATE mdm.device SET legacy_device_id=$2 WHERE id=$1`, [id, legacy]);
        return {id, legacy, undo: async () => { await w.sys.query(`UPDATE mdm.device SET legacy_device_id=NULL WHERE id=$1`, [id]); await w.sys.query(`DELETE FROM devices WHERE id=$1`, [legacy]); }};
      }

      it('a device cannot lock itself or start Lost Mode against itself (header or body), but can refresh itself and act on others', async () => {
        const user = await w.makeUser({plan: 'pro'});
        const d = await linked(user);
        try {
          const post = (type: string, extra: object = {}, header?: string) => {
            const req = http().post('/api/mdm/commands').set('authorization', user.auth);
            return (header ? req.set('x-current-device-id', header) : req).send({deviceId: d.id, type, ...extra});
          };
          for (const type of ['DeviceLock', 'RestartDevice']) {
            const viaHeader = await post(type, {}, d.legacy);
            expect(viaHeader.status).toBe(403);
            expect(viaHeader.body.code).toBe('SAME_DEVICE_RESTRICTED');
          }
          expect((await post('EnableLostMode', {params: {message: 'x'}}, d.id)).body.code).toBe('SAME_DEVICE_RESTRICTED'); // the managed id counts too
          expect((await post('DeviceLock', {currentDeviceId: d.legacy})).body.code).toBe('SAME_DEVICE_RESTRICTED'); // body form, like the platform's rule
          expect((await post('DeviceInformation', {}, d.legacy)).status).toBe(201);
          expect((await post('DeviceLock', {}, `dev_${randomUUID()}`)).status).toBe(201); // a different device is fine
          expect((await post('DeviceLock')).status).toBe(201); // web/desktop callers have no current device
        } finally {
          await d.undo();
        }
      });

      it('a high platform risk score pauses remote commands for review, except stopping Lost Mode and refreshing', async () => {
        const user = await w.makeUser({plan: 'pro'});
        const d = await linked(user);
        await w.sys.query(`INSERT INTO r7.device_trust (device_id, owner_id, state, risk_score, risk_updated_at, updated_at, version) VALUES ($1,$2,'verified',90, now(), now(), 1)`, [d.legacy, user.id]);
        try {
          const lock = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: d.id, type: 'DeviceLock'});
          expect(lock.status).toBe(403);
          expect(lock.body.code).toBe('HIGH_RISK_REVIEW');
          expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: d.id, type: 'DisableLostMode'})).status).toBe(201);
          expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: d.id, type: 'DeviceInformation'})).status).toBe(201);
          await w.sys.query(`UPDATE r7.device_trust SET risk_score = 79 WHERE device_id=$1`, [d.legacy]);
          expect((await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: d.id, type: 'DeviceLock'})).status).toBe(201); // below the threshold
        } finally {
          await w.sys.query(`DELETE FROM r7.device_trust WHERE device_id=$1`, [d.legacy]);
          await d.undo();
        }
      });
    });

    it('a suspended account\'s queued lock is not sent (account state is re-checked at dispatch)', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {id} = await verifiedDevice(user);
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
      await w.sys.query(`UPDATE users SET operations_suspended = true WHERE id=$1`, [user.id]);
      const pushes = w.apns.pushes.length;
      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect(w.apns.pushes.length).toBe(pushes);
      expect((await w.sys.query(`SELECT status, error_code FROM mdm.command WHERE id=$1`, [created.body.id])).rows[0]).toEqual({status: 'ERROR', error_code: 'ACCOUNT_RESTRICTED'});
    });

    it('a device that stops being verified loses its actions before a queued command is sent', async () => {
      const user = await w.makeUser({plan: 'pro'});
      const {id} = await verifiedDevice(user);
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
      await w.sys.query(`UPDATE mdm.device SET enrollment_state='DEGRADED' WHERE id=$1`, [id]);
      await w.app.get(DispatcherService).dispatch(created.body.id);
      expect((await w.sys.query(`SELECT status, error_code FROM mdm.command WHERE id=$1`, [created.body.id])).rows[0]).toEqual({status: 'ERROR', error_code: 'CAPABILITY_ENROLLMENT_REQUIRED'});
    });
  });

  describe('command abuse cases', () => {
    let user: User;
    let id: string;
    beforeAll(async () => {
      user = await w.makeUser({plan: 'pro'});
      id = (await verifiedDevice(user)).id;
    });

    it('rejects unknown commands, unexpected parameters, oversize or markup parameters, and missing devices', async () => {
      const post = (body: object) => http().post('/api/mdm/commands').set('authorization', user.auth).send(body);
      expect((await post({deviceId: id, type: 'ArbitraryShell'})).status).toBe(400);
      expect((await post({deviceId: id, type: 'DeviceLock', params: {shell: 'rm -rf /'}})).status).toBe(400);
      expect((await post({deviceId: id, type: 'EnableLostMode', params: {message: '<img src=x onerror=alert(1)>'}})).status).toBe(400);
      expect((await post({deviceId: id, type: 'EnableLostMode', params: {message: 'a'.repeat(500)}})).status).toBe(400);
      expect((await post({deviceId: id, type: 'EnableLostMode', params: {}})).status).toBe(400);
      expect((await post({deviceId: randomUUID(), type: 'DeviceLock'})).status).toBe(404);
      // A missing or malformed id must be refused, never treated as "no filter" (which would pick the user's first device).
      expect((await post({type: 'DeviceLock'})).status).toBe(400);
      expect((await post({deviceId: null, type: 'DeviceLock'})).status).toBe(400);
      expect((await post({deviceId: {not: ''}, type: 'DeviceLock'})).status).toBe(400); // a Prisma filter object must not pass as an id
      expect((await post({deviceId: [id], type: 'DeviceLock'})).status).toBe(400);
      expect((await post({deviceId: "'; DROP TABLE mdm.device;--", type: 'DeviceLock'})).status).toBe(400);
      expect((await post({deviceId: id, type: '__proto__'})).status).toBe(400);
      expect((await post({deviceId: id, type: 'constructor'})).status).toBe(400);
      expect((await w.sys.query(`SELECT to_regclass('mdm.device') t`)).rows[0].t).toBe('mdm.device');
    });

    it('is idempotent: a retried request with the same key returns the same command, and keys are per person', async () => {
      const key = `idem-${randomUUID()}`;
      const a = await http().post('/api/mdm/commands').set('authorization', user.auth).set('idempotency-key', key).send({deviceId: id, type: 'DeviceLock'});
      const b = await http().post('/api/mdm/commands').set('authorization', user.auth).set('idempotency-key', key).send({deviceId: id, type: 'DeviceLock'});
      expect(a.status).toBe(201);
      expect(b.body.id).toBe(a.body.id);
      expect((await w.sys.query(`SELECT count(*)::int n FROM mdm.command WHERE idempotency_key=$1`, [key])).rows[0].n).toBe(1);
    });

    it('can cancel a queued command but not one that has already been sent', async () => {
      const queued = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
      expect((await http().post(`/api/mdm/commands/${queued.body.id}/cancel`).set('authorization', user.auth)).body.status).toBe('CANCELLED');
      const sent = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'DeviceLock'});
      await w.sys.query(`UPDATE mdm.command SET status='SENT' WHERE id=$1`, [sent.body.id]);
      expect((await http().post(`/api/mdm/commands/${sent.body.id}/cancel`).set('authorization', user.auth)).status).toBe(409);
    });

    it('the command response and the audit trail never contain secrets or raw payloads', async () => {
      const created = await http().post('/api/mdm/commands').set('authorization', user.auth).send({deviceId: id, type: 'EnableLostMode', params: {message: 'Call me', phoneNumber: '555'}});
      expect(Object.keys(created.body).sort()).toEqual(['approvalRequired', 'commandType', 'deviceId', 'errorCode', 'expiresAt', 'id', 'queuedAt', 'risk', 'status']);
      const detail = await http().get(`/api/mdm/devices/${id}`).set('authorization', user.auth);
      expect(JSON.stringify(detail.body)).not.toMatch(/push-magic-secret|unlock-token|pushToken|payload|nonce|commandUuid/i);
    });

    it('every accepted and denied sensitive action leaves an audit event, and the chain is intact', async () => {
      const tenant = (await w.sys.query(`SELECT tenant_id FROM mdm.device WHERE id=$1`, [id])).rows[0].tenant_id;
      const rows = (await w.sys.query(`SELECT action, outcome FROM mdm.audit_event WHERE tenant_id=$1`, [tenant])).rows;
      expect(rows.some(r => r.action === 'command.DeviceLock.request' && r.outcome === 'ACCEPTED')).toBe(true);
      expect(rows.some(r => r.action === 'enrollment.apple.created')).toBe(true);
      const {AuditService} = await import('../../src/common/audit.service');
      expect(await w.app.get(AuditService).verifyChain(tenant)).toBeNull();
    });
  });

  describe('consent text and plan reporting', () => {
    it('serves the current disclosure for each ownership type', async () => {
      const personal = await http().get('/api/mdm/consent?kind=PERSONAL').set('authorization', (await w.makeUser()).auth);
      expect(personal.body).toMatchObject({version: CONSENT_VERSION, kind: 'PERSONAL'});
      expect(personal.body.text).toMatch(/personal apps/);
      const company = await http().get('/api/mdm/consent?kind=COMPANY').set('authorization', (await w.makeUser()).auth);
      expect(company.body.kind).toBe('COMPANY');
    });
  });
});

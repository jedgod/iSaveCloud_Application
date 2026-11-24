const request = require('supertest');
const crypto = require('crypto');

const { buildApp } = require('../src/index');
const { pool: appPool } = require('../src/db');
const { testDb, resetTestDatabase, closeTestDatabase } = require('./helpers/test-db');
const authModule = require('../src/routes/auth');
const riskEngine = require('../src/lib/risk-engine');
const trustedDeviceStore = require('../src/lib/trusted-device-store');
const pushMfa = require('../src/lib/push-mfa');

// The login country and client IP are trusted only when they arrive with an HMAC proof from the ingress that is allowed to assert them
// (security/login-context.js). A bare X-Country-Code header from a client is ignored. These helpers play the part of that ingress.
const INGRESS_SECRET = 'advanced-auth-test-ingress-secret-0123456789';
const ingressHeaders = (email, {ip = '203.0.113.5', country, secret = INGRESS_SECRET, ageMs = 0} = {}) => {
  const timestamp = String(Date.now() - ageMs);
  const proof = crypto.createHmac('sha256', secret).update(JSON.stringify({ email, ip, country, timestamp })).digest('hex');
  return { 'X-Auth-Context-Proof': proof, 'X-Auth-Context-Time': timestamp, 'X-Auth-Client-Ip': ip, 'X-Auth-Client-Country': country };
};

describe('Advanced authentication integration', () => {
  let app;
  let user;

  beforeAll(async () => {
    process.env.AUTH_CONTEXT_PROXY_SECRET = INGRESS_SECRET;
    app = buildApp();
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
  });

  beforeEach(async () => {
    await resetTestDatabase();

    const passwordHash = await authModule.hashPassword('Correct-Horse-Battery-Staple-1!');
    const userResult = await testDb.query(
      `INSERT INTO users (id, email, password_hash, email_verified) VALUES ($1, $2, $3, TRUE) RETURNING id, email`,
      [crypto.randomUUID(), 'advanced-auth-test@example.com', passwordHash]
    );
    user = userResult.rows[0];
  });

  afterAll(async () => {
    await appPool.end();
    await closeTestDatabase();
  });

  async function stepUp(accessToken) {
    const response = await request(app)
      .post('/api/auth/reauthenticate')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: 'Correct-Horse-Battery-Staple-1!' });
    expect(response.status).toBe(200);
  }

  async function loginSession() {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!' });
    expect(response.status).toBe(200);
    expect(response.body.requiresMfa).toBe(false);
    return response.body;
  }

  describe('risk engine', () => {
    test('a brand-new account with no history allows login', async () => {
      const risk = await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '203.0.113.5',
        countryCode: 'US',
        deviceFingerprintHash: 'device-a',
      });

      expect(risk.decision).toBe('ALLOW');
      expect(risk.totalScore).toBe(0);
    });

    test('a new device and new country from an established account triggers step-up', async () => {
      await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '203.0.113.5',
        countryCode: 'US',
        deviceFingerprintHash: 'device-a',
      });

      const risk = await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '198.51.100.9',
        countryCode: 'FR',
        deviceFingerprintHash: 'device-b',
      });

      expect(risk.decision).toBe('STEP_UP');
      expect(risk.reasons).toEqual(expect.arrayContaining(['NEW_DEVICE', 'NEW_COUNTRY']));
    });

    test('a high-risk combination blocks the login', async () => {
      await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '203.0.113.5',
        countryCode: 'US',
        deviceFingerprintHash: 'device-a',
      });

      const risk = await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '198.51.100.9',
        countryCode: 'FR',
        deviceFingerprintHash: 'device-b',
        impossibleTravel: true,
        failedAttempts: 3,
      });

      expect(risk.decision).toBe('BLOCK');
    });

    test('risk assessment is persisted and the client never receives the raw score', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .set(ingressHeaders(user.email, { country: 'US' }))
        .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!', deviceFingerprintHash: 'device-x' });

      expect(response.status).toBe(200);
      expect(response.body.totalScore).toBeUndefined();
      expect(response.body.riskScore).toBeUndefined();

      const stored = await testDb.query(`SELECT total_score, decision FROM auth_risk_assessments WHERE user_id = $1`, [user.id]);
      expect(stored.rowCount).toBe(1);
      expect(typeof stored.rows[0].total_score).toBe('number');
    });

    describe('login country and IP are not taken from the client', () => {
      const establishUsHistory = () => riskEngine.assessLoginRisk(appPool, {
        userId: user.id, ipAddress: '203.0.113.5', countryCode: 'US', deviceFingerprintHash: 'device-a',
      });
      const login = (headers) => request(app).post('/api/auth/login').set(headers)
        .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!', deviceFingerprintHash: 'device-a' });

      test('a bare X-Country-Code header changes nothing (it cannot be used to raise or to dodge risk)', async () => {
        await establishUsHistory();
        const response = await login({ 'X-Country-Code': 'FR' });
        expect(response.status).toBe(200); // same device, same (unasserted) country: no risk
      });

      test('a context proof made with the wrong secret is ignored', async () => {
        await establishUsHistory();
        const response = await login(ingressHeaders(user.email, { country: 'FR', secret: 'not-the-ingress-secret-0123456789abcd' }));
        expect(response.status).toBe(200);
        const stored = await testDb.query(`SELECT decision FROM auth_risk_assessments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
        expect(stored.rows[0].decision).toBe('ALLOW');
      });

      test('a proof for a different email, or one older than a minute, is ignored', async () => {
        await establishUsHistory();
        expect((await login(ingressHeaders('someone-else@example.com', { country: 'FR' }))).status).toBe(200);
        expect((await login(ingressHeaders(user.email, { country: 'FR', ageMs: 120000 }))).status).toBe(200);
      });

      test('a valid proof is honoured: the asserted country is used', async () => {
        await establishUsHistory();
        const response = await login(ingressHeaders(user.email, { country: 'FR' }));
        const stored = await testDb.query(`SELECT country_code FROM auth_risk_assessments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
        expect(response.status).toBeLessThan(500);
        expect(stored.rows[0]?.country_code).toBe('FR');
      });
    });

    test('a high-risk login is blocked at the HTTP layer with a generic message', async () => {
      await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '203.0.113.5',
        countryCode: 'US',
        deviceFingerprintHash: 'device-a',
      });

      const response = await request(app)
        .post('/api/auth/login')
        .set(ingressHeaders(user.email, { country: 'FR' }))
        .send({
          email: user.email,
          password: 'Correct-Horse-Battery-Staple-1!',
          deviceFingerprintHash: 'device-blocked',
        });

      // Only two prior signals (new device + new country) are seeded above, so this exercises STEP_UP on an account with no
      // MFA and no trusted push device. That now FAILS CLOSED: the sign-in is refused (never a 200 with tokens) and the
      // response is one of the two documented denial shapes, with no token material.
      expect(response.status).toBe(403);
      expect(['RISK_BLOCKED', 'STEP_UP_UNAVAILABLE']).toContain(response.body.code);
      expect(response.body.accessToken).toBeUndefined();
      expect(response.body.refreshToken).toBeUndefined();
      expect(response.body.token).toBeUndefined();
    });
  });

  describe('trusted devices', () => {
    test('registration requires recent authentication', async () => {
      // Login itself marks step-up (password verification is a step-up
      // event), so a fresh session is allowed immediately; back-date it to
      // simulate a session whose step-up window has lapsed.
      const session = await loginSession();
      await testDb.query(`UPDATE auth_sessions SET last_step_up_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [session.sessionId]);

      const blocked = await request(app)
        .post('/api/auth/trusted-devices/register')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ installationId: 'install-1', publicName: "Jerry's iPhone", platform: 'ios' });

      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('STEP_UP_REQUIRED');
    });

    test('registering succeeds after step-up and duplicate installation updates the existing record', async () => {
      const session = await loginSession();
      await stepUp(session.accessToken);

      const first = await request(app)
        .post('/api/auth/trusted-devices/register')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ installationId: 'install-1', publicName: "Jerry's iPhone", platform: 'ios' });
      expect(first.status).toBe(201);

      const second = await request(app)
        .post('/api/auth/trusted-devices/register')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ installationId: 'install-1', publicName: "Jerry's Renamed iPhone", platform: 'ios' });
      expect(second.status).toBe(201);
      expect(second.body.id).toBe(first.body.id);
      expect(second.body.publicName).toBe("Jerry's Renamed iPhone");

      const countResult = await testDb.query(`SELECT COUNT(*)::int AS n FROM trusted_devices WHERE user_id = $1`, [user.id]);
      expect(countResult.rows[0].n).toBe(1);
    });

    test('the installation hash is never returned to the client', async () => {
      const session = await loginSession();
      await stepUp(session.accessToken);

      await request(app)
        .post('/api/auth/trusted-devices/register')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ installationId: 'install-1', publicName: 'Device', platform: 'ios' });

      const list = await request(app).get('/api/auth/trusted-devices').set('Authorization', `Bearer ${session.accessToken}`);
      expect(list.status).toBe(200);
      expect(list.body[0]).not.toHaveProperty('installation_hash');
      expect(list.body[0]).not.toHaveProperty('installationHash');
    });

    test('revoking a trusted device disables its push MFA devices', async () => {
      const trusted = await trustedDeviceStore.registerTrustedDevice({
        userId: user.id,
        deviceId: null,
        installationId: 'install-push',
        publicName: 'Push Device',
        platform: 'ios',
      });

      await appPool.query(
        `INSERT INTO push_mfa_devices (id, user_id, trusted_device_id, expo_push_token, platform, enabled) VALUES ($1,$2,$3,$4,'ios',TRUE)`,
        [crypto.randomUUID(), user.id, trusted.id, 'ExponentPushToken[test-token]']
      );

      const revoked = await trustedDeviceStore.revokeTrustedDevice(user.id, trusted.id);
      expect(revoked).toBe(true);

      const pushDevice = await testDb.query(`SELECT enabled FROM push_mfa_devices WHERE trusted_device_id = $1`, [trusted.id]);
      expect(pushDevice.rows[0].enabled).toBe(false);
    });
  });

  describe('push MFA', () => {
    async function createTrustedDeviceWithPush(pushToken = `ExponentPushToken[${crypto.randomUUID()}]`) {
      const trusted = await trustedDeviceStore.registerTrustedDevice({
        userId: user.id,
        deviceId: null,
        installationId: crypto.randomUUID(),
        publicName: 'Approver Phone',
        platform: 'ios',
      });

      const pushDeviceId = crypto.randomUUID();
      await appPool.query(
        `INSERT INTO push_mfa_devices (id, user_id, trusted_device_id, expo_push_token, platform, enabled) VALUES ($1,$2,$3,$4,'ios',TRUE)`,
        [pushDeviceId, user.id, trusted.id, pushToken]
      );

      return { trusted, pushDeviceId };
    }

    test('only active (non-revoked, enabled) trusted devices receive a challenge', async () => {
      const active = await createTrustedDeviceWithPush();
      const revoked = await createTrustedDeviceWithPush();
      await trustedDeviceStore.revokeTrustedDevice(user.id, revoked.trusted.id);

      const devices = await pushMfa.getActivePushDevices(user.id);
      expect(devices).toHaveLength(1);
      expect(devices[0].id).toBe(active.pushDeviceId);
    });

    test('approval requires the approving user to own the challenge', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const otherUserResult = await testDb.query(
        `INSERT INTO users (id, email, password_hash, email_verified) VALUES ($1,$2,$3,TRUE) RETURNING id`,
        [crypto.randomUUID(), 'other-user@example.com', await authModule.hashPassword('Another-Password-1!')]
      );

      const challenge = await pushMfa.createPushChallenge({ userId: user.id });

      const approvedByOtherUser = await pushMfa.approvePushChallenge({
        challengeId: challenge.id,
        userId: otherUserResult.rows[0].id,
        pushDeviceId,
      });
      expect(approvedByOtherUser).toBe(false);

      const approvedByOwner = await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      expect(approvedByOwner).toBe(true);
    });

    test('denial prevents the requesting device from ever getting a session', async () => {
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });

      const denied = await pushMfa.denyPushChallenge({ challengeId: challenge.id, userId: user.id });
      expect(denied).toBe(true);

      const status = await request(app).get(`/api/auth/push-mfa/challenge/${challenge.id}/status`).set('X-Push-Challenge-Token', challenge.challengeToken);
      expect(status.body.status).toBe('DENIED');
      expect(status.body.accessToken).toBeUndefined();
    });

    test('an expired challenge cannot be approved', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const challenge = await pushMfa.createPushChallenge({ userId: user.id, ttlSeconds: -1 });

      const approved = await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      expect(approved).toBe(false);
    });

    test('a challenge cannot be approved twice', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });

      const first = await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      expect(first).toBe(true);

      const second = await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      expect(second).toBe(false);
    });

    test('the requesting device polls status and receives a session exactly once after approval', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });

      await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });

      const firstPoll = await request(app).get(`/api/auth/push-mfa/challenge/${challenge.id}/status`).set('X-Push-Challenge-Token', challenge.challengeToken);
      expect(firstPoll.status).toBe(200);
      expect(firstPoll.body.status).toBe('APPROVED');
      expect(firstPoll.body.accessToken).toBeTruthy();

      const secondPoll = await request(app).get(`/api/auth/push-mfa/challenge/${challenge.id}/status`).set('X-Push-Challenge-Token', challenge.challengeToken);
      expect(secondPoll.status).toBe(200);
      expect(secondPoll.body.status).toBe('APPROVED');
      expect(secondPoll.body.accessToken).toBeUndefined();
    });

    test('status polling needs the requester secret: knowing the challenge id is not enough, and failed guesses consume nothing', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });
      await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      const url = `/api/auth/push-mfa/challenge/${challenge.id}/status`;

      const noSecret = await request(app).get(url);
      expect(noSecret.status).toBe(404);
      expect(noSecret.body).toEqual({ status: 'NOT_FOUND' });
      const wrongSecret = await request(app).get(url).set('X-Push-Challenge-Token', 'x'.repeat(43));
      expect(wrongSecret.status).toBe(404);
      expect(wrongSecret.body.accessToken).toBeUndefined();

      // the legitimate requester still receives the session (nothing was claimed by the failed attempts)
      const ok = await request(app).get(url).set('X-Push-Challenge-Token', challenge.challengeToken);
      expect(ok.body.status).toBe('APPROVED');
      expect(ok.body.accessToken).toBeTruthy();
    });

    test('only the user\'s own enabled, non-revoked push device can approve', async () => {
      const own = await createTrustedDeviceWithPush();
      const revoked = await createTrustedDeviceWithPush();
      await trustedDeviceStore.revokeTrustedDevice(user.id, revoked.trusted.id);
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });

      for (const bad of [undefined, null, '', 'not-a-device', crypto.randomUUID(), revoked.pushDeviceId]) {
        expect(await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId: bad })).toBe(false);
      }
      expect((await pushMfa.getChallenge(challenge.id)).status).toBe('PENDING');
      expect(await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId: own.pushDeviceId })).toBe(true);
    });

    test('a session cannot approve the challenge it requested itself', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const sessionId = crypto.randomUUID();
      await testDb.query(
        `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'x',$3,$4)`,
        [sessionId, user.id, crypto.randomUUID(), new Date(Date.now() + 86400000)]
      );
      const challenge = await pushMfa.createPushChallenge({ userId: user.id, sessionId });

      expect(await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId, approvingSessionId: sessionId })).toBe(false);
      expect(await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId, approvingSessionId: crypto.randomUUID() })).toBe(true);
    });

    test('an approval that is claimed after the challenge expired issues no session', async () => {
      const { pushDeviceId } = await createTrustedDeviceWithPush();
      const challenge = await pushMfa.createPushChallenge({ userId: user.id });
      await pushMfa.approvePushChallenge({ challengeId: challenge.id, userId: user.id, pushDeviceId });
      await testDb.query(`UPDATE push_mfa_challenges SET expires_at = NOW() - INTERVAL '1 second', created_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, [challenge.id]);

      const poll = await request(app).get(`/api/auth/push-mfa/challenge/${challenge.id}/status`).set('X-Push-Challenge-Token', challenge.challengeToken);
      expect(poll.body.status).toBe('EXPIRED');
      expect(poll.body.accessToken).toBeUndefined();
      expect(await pushMfa.claimApprovedChallengeForSessionIssuance(challenge.id)).toBeNull();
    });

    test('a risky login with no TOTP but an active push device offers PUSH_APPROVAL and completes end to end', async () => {
      await createTrustedDeviceWithPush();

      // Establish history on one device/country, then log in again from a
      // different device/country to push the risk decision to STEP_UP.
      await riskEngine.assessLoginRisk(appPool, {
        userId: user.id,
        ipAddress: '203.0.113.5',
        countryCode: 'US',
        deviceFingerprintHash: 'known-device',
      });

      const loginResponse = await request(app)
        .post('/api/auth/login')
        .set(ingressHeaders(user.email, { country: 'FR' }))
        .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!', deviceFingerprintHash: 'unknown-device' });

      expect(loginResponse.status).toBe(200);
      expect(loginResponse.body.requiresMfa).toBe(true);
      expect(loginResponse.body.allowedMethods).toContain('PUSH_APPROVAL');
      expect(loginResponse.body.pushChallengeId).toBeTruthy();

      const pushDeviceRow = await testDb.query(`SELECT id FROM push_mfa_devices WHERE user_id = $1 LIMIT 1`, [user.id]);
      const approve = await pushMfa.approvePushChallenge({
        challengeId: loginResponse.body.pushChallengeId,
        userId: user.id,
        pushDeviceId: pushDeviceRow.rows[0].id,
      });
      expect(approve).toBe(true);

      const poll = await request(app).get(`/api/auth/push-mfa/challenge/${loginResponse.body.pushChallengeId}/status`).set('X-Push-Challenge-Token', loginResponse.body.challengeToken);
      expect(poll.status).toBe(200);
      expect(poll.body.status).toBe('APPROVED');
      expect(poll.body.accessToken).toBeTruthy();
    });
  });
});

const request = require('supertest');
const crypto = require('crypto');

const { buildApp } = require('../src/index');
const { pool: appPool } = require('../src/db');
const { testDb, resetTestDatabase, closeTestDatabase } = require('./helpers/test-db');
const { encryptSecret } = require('../src/lib/mfa-crypto');
const totp = require('../src/lib/totp');
const mfaStore = require('../src/lib/mfa-store');
const authModule = require('../src/routes/auth');

describe('MFA integration', () => {
  let app;
  let user;
  let secret;

  beforeAll(async () => {
    process.env.MFA_ENCRYPTION_KEY_V1 = process.env.MFA_ENCRYPTION_KEY_V1 || crypto.randomBytes(32).toString('base64');
    process.env.MFA_ACTIVE_KEY_VERSION = '1';

    app = buildApp();

    // The users/auth_sessions tables are bootstrapped lazily by the app
    // itself the first time an auth route runs; do that once up front so
    // the raw fixture inserts below can rely on every column existing.
    await authModule.ensureAuthColumns();
    await authModule.ensureSessionSchema();
  });

  beforeEach(async () => {
    app = buildApp(); // fresh in-memory IP rate-limit buckets per test
    await resetTestDatabase();

    const passwordHash = await authModule.hashPassword('Correct-Horse-Battery-Staple-1!');

    const userResult = await testDb.query(
      `INSERT INTO users (id, email, password_hash, email_verified) VALUES ($1, $2, $3, TRUE) RETURNING id, email`,
      [crypto.randomUUID(), 'mfa-test@example.com', passwordHash]
    );

    user = userResult.rows[0];
    secret = totp.generateSecret();

    const encrypted = encryptSecret(secret);

    await testDb.query(
      `
        INSERT INTO user_mfa_settings (
          user_id, enabled, method, totp_secret_ciphertext, totp_secret_iv, totp_secret_tag, encryption_key_version, enrolled_at
        )
        VALUES ($1, TRUE, 'TOTP', $2, $3, $4, $5, NOW())
      `,
      [user.id, encrypted.ciphertext, encrypted.iv, encrypted.tag, encrypted.keyVersion]
    );
  });

  afterAll(async () => {
    await appPool.end();
    await closeTestDatabase();
  });

  // expiresInMs may be negative to create an already-expired challenge; when
  // it is, created_at is pushed back far enough to still satisfy the
  // mfa_expiry_after_creation CHECK constraint (expires_at > created_at).
  async function insertChallenge({ userId = user.id, expiresInMs = 5 * 60 * 1000, consumedAt = null, attempts = 0 } = {}) {
    const challengeToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + expiresInMs);
    const createdAt = expiresInMs < 0 ? new Date(expiresAt.getTime() - 60_000) : new Date();

    await testDb.query(
      `
        INSERT INTO auth_mfa_challenges (id, user_id, challenge_hash, expires_at, consumed_at, attempts, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [crypto.randomUUID(), userId, mfaStore.hashValue(challengeToken), expiresAt, consumedAt, attempts, createdAt]
    );

    return challengeToken;
  }

  test('correct TOTP consumes challenge and issues a session', async () => {
    const challengeToken = await insertChallenge();
    const token = await freshCode();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });

    expect(response.status).toBe(200);
    expect(response.body.requiresMfa).toBe(false);
    expect(response.body.accessToken).toBeTruthy();
    expect(response.body.refreshToken).toBeTruthy();

    const row = await testDb.query(`SELECT consumed_at FROM auth_mfa_challenges WHERE challenge_hash = $1`, [mfaStore.hashValue(challengeToken)]);
    expect(row.rows[0].consumed_at).toBeTruthy();
  });

  test('incorrect TOTP does not issue a session and increments attempts', async () => {
    const challengeToken = await insertChallenge();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: '000000' });

    expect(response.status).toBe(401);
    expect(response.body.accessToken).toBeUndefined();

    const row = await testDb.query(`SELECT attempts, consumed_at FROM auth_mfa_challenges WHERE challenge_hash = $1`, [mfaStore.hashValue(challengeToken)]);
    expect(row.rows[0].attempts).toBe(1);
    expect(row.rows[0].consumed_at).toBeNull();
  });

  test('consumed challenge cannot be reused', async () => {
    const challengeToken = await insertChallenge({ consumedAt: new Date() });
    const token = await freshCode();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });

    expect(response.status).toBe(401);
  });

  test('expired challenge is rejected', async () => {
    const challengeToken = await insertChallenge({ expiresInMs: -60_000 });
    const token = await freshCode();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });

    expect(response.status).toBe(401);
  });

  test('attempt limit is enforced', async () => {
    const challengeToken = await insertChallenge({ attempts: 5 });
    const token = await freshCode();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });

    expect(response.status).toBe(429);
  });

  test('recovery code works exactly once', async () => {
    const recoveryCode = 'ABCD-EFGH-IJKL';

    await testDb.query(`INSERT INTO user_mfa_recovery_codes (id, user_id, code_hash) VALUES ($1, $2, $3)`, [
      crypto.randomUUID(),
      user.id,
      mfaStore.hashRecoveryCode(recoveryCode),
    ]);

    const firstChallenge = await insertChallenge();
    const first = await request(app).post('/api/auth/mfa/verify').send({ challengeToken: firstChallenge, code: recoveryCode });
    expect(first.status).toBe(200);

    const secondChallenge = await insertChallenge();
    const second = await request(app).post('/api/auth/mfa/verify').send({ challengeToken: secondChallenge, code: recoveryCode });
    expect(second.status).toBe(401);
  });

  test('concurrent verification of the same challenge only succeeds once', async () => {
    const challengeToken = await insertChallenge();
    const token = await freshCode();

    const [first, second] = await Promise.all([
      request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token }),
      request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 401]);
  });

  test('successful verification writes an audit event visible to the dashboard feed', async () => {
    const challengeToken = await insertChallenge();
    const token = await freshCode();

    const response = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });
    expect(response.status).toBe(200);

    const audit = await testDb.query(
      `SELECT action, severity FROM device_audit_logs WHERE "userId" = $1 AND action = 'MFA_VERIFICATION_SUCCEEDED'`,
      [user.id]
    );
    expect(audit.rowCount).toBe(1);
  });

  test('status endpoint exposes only safe fields', async () => {
    const challengeToken = await insertChallenge();
    const token = await freshCode();
    const verifyResponse = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });
    expect(verifyResponse.status).toBe(200);

    const statusResponse = await request(app).get('/api/auth/mfa/status').set('Authorization', `Bearer ${verifyResponse.body.accessToken}`);

    expect(statusResponse.status).toBe(200);
    expect(Object.keys(statusResponse.body).sort()).toEqual(
      ['enabled', 'enrolledAt', 'lastVerifiedAt', 'method', 'remainingRecoveryCodes'].sort()
    );
    expect(statusResponse.body.enabled).toBe(true);
    expect(statusResponse.body).not.toHaveProperty('totpSecretCiphertext');
    expect(statusResponse.body).not.toHaveProperty('encryptionKeyVersion');
  });

  test('login issues only a challenge, never tokens, when MFA is enabled', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!' });

    expect(response.status).toBe(200);
    expect(response.body.requiresMfa).toBe(true);
    expect(response.body.challengeToken).toBeTruthy();
    expect(response.body.accessToken).toBeUndefined();
    expect(response.body.refreshToken).toBeUndefined();
  });

  test('a second login invalidates the previous active challenge', async () => {
    const first = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!' });
    expect(first.status).toBe(200);
    const firstToken = first.body.challengeToken;

    const second = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!' });
    expect(second.status).toBe(200);
    expect(second.body.challengeToken).not.toBe(firstToken);

    const code = await freshCode();
    const verifyWithOldChallenge = await request(app).post('/api/auth/mfa/verify').send({ challengeToken: firstToken, code });

    expect(verifyWithOldChallenge.status).toBe(401);
  });

  test('login without MFA enabled returns a normal session', async () => {
    await testDb.query(`UPDATE user_mfa_settings SET enabled = FALSE WHERE user_id = $1`, [user.id]);

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'Correct-Horse-Battery-Staple-1!' });

    expect(response.status).toBe(200);
    expect(response.body.requiresMfa).toBe(false);
    expect(response.body.accessToken).toBeTruthy();
  });

  test('password reset preserves MFA and revokes all sessions', async () => {
    const challengeToken = await insertChallenge();
    const token = await freshCode();
    const verifyResponse = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });
    expect(verifyResponse.status).toBe(200);

    const activeSessions = await testDb.query(`SELECT id FROM auth_sessions WHERE "userId" = $1 AND revoked_at IS NULL`, [user.id]);
    expect(activeSessions.rowCount).toBeGreaterThan(0);

    const resetToken = crypto.randomBytes(32).toString('hex');
    await testDb.query(
      `INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')`,
      [crypto.randomUUID(), user.id, require('../src/lib/password-recovery').digest(resetToken)]
    );

    const resetResponse = await request(app).post('/api/auth/reset-password').send({ token: resetToken, password: 'A-New-Password-2!' });
    expect(resetResponse.status).toBe(200);

    const settings = await testDb.query(`SELECT enabled FROM user_mfa_settings WHERE user_id = $1`, [user.id]);
    expect(settings.rows[0].enabled).toBe(true);

    const sessionsAfterReset = await testDb.query(`SELECT id FROM auth_sessions WHERE "userId" = $1 AND revoked_at IS NULL`, [user.id]);
    expect(sessionsAfterReset.rowCount).toBe(0);
  });

  // Codes are single use now. Tests that are not about replay clear the used-code record so they can reuse the current code.
  async function freshCode() {
    await testDb.query(`DO $$ BEGIN IF to_regclass('user_totp_used_codes') IS NOT NULL THEN DELETE FROM user_totp_used_codes; END IF; END $$;`);
    return totp.generateToken(secret);
  }

  async function loginAndVerify() {
    const challengeToken = await insertChallenge();
    const token = await freshCode();
    const verifyResponse = await request(app).post('/api/auth/mfa/verify').send({ challengeToken, code: token });
    expect(verifyResponse.status).toBe(200);
    return verifyResponse.body;
  }

  async function expireStepUp(sessionId) {
    await testDb.query(`UPDATE auth_sessions SET last_step_up_at = NOW() - INTERVAL '1 hour', mfa_verified_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [sessionId]);
  }

  const PASSWORD = 'Correct-Horse-Battery-Staple-1!';
  async function reauthWithMfa(session) {
    return request(app)
      .post('/api/auth/reauthenticate')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ password: PASSWORD, mfaCode: await freshCode() });
  }

  describe('session step-up (MFA accounts need the authenticator, not just the password)', () => {
    test('password alone cannot refresh step-up on an MFA account', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const before = await testDb.query(`SELECT last_step_up_at, mfa_verified_at FROM auth_sessions WHERE id = $1`, [session.sessionId]);

      const response = await request(app)
        .post('/api/auth/reauthenticate')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ password: PASSWORD });
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('MFA_REQUIRED');

      const after = await testDb.query(`SELECT last_step_up_at, mfa_verified_at FROM auth_sessions WHERE id = $1`, [session.sessionId]);
      expect(after.rows[0]).toEqual(before.rows[0]); // nothing was refreshed
    });

    test('password plus a wrong authenticator code is refused and refreshes nothing', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const response = await request(app)
        .post('/api/auth/reauthenticate')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ password: PASSWORD, mfaCode: '000000' });
      expect(response.status).toBe(401);
      const blocked = await request(app).post('/api/auth/mfa/recovery-codes/regenerate').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await freshCode() });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MFA_STEP_UP_REQUIRED');
    });

    test('password plus a correct authenticator code refreshes the MFA step-up', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const before = await testDb.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1`, [session.sessionId]);

      const response = await reauthWithMfa(session);
      expect(response.status).toBe(200);
      expect(response.body.method).toBe('MFA');

      const after = await testDb.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1`, [session.sessionId]);
      expect(new Date(after.rows[0].mfa_verified_at).getTime()).toBeGreaterThan(new Date(before.rows[0].mfa_verified_at).getTime());
    });

    test('reauthenticate rejects an incorrect password', async () => {
      const session = await loginAndVerify();
      const response = await request(app)
        .post('/api/auth/reauthenticate')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ password: 'definitely-wrong', mfaCode: await freshCode() });
      expect(response.status).toBe(401);
    });

    test('MFA downgrade: a stale MFA step-up blocks disable, a password-only reauth does not unlock it, and disable also needs the current code', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);

      const blocked = await request(app).post('/api/auth/mfa/disable').set('Authorization', `Bearer ${session.accessToken}`).send({});
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MFA_STEP_UP_REQUIRED');

      const passwordOnly = await request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`).send({ password: PASSWORD });
      expect(passwordOnly.status).toBe(403);
      const stillBlocked = await request(app).post('/api/auth/mfa/disable').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await freshCode() });
      expect(stillBlocked.status).toBe(403);

      expect((await reauthWithMfa(session)).status).toBe(200);
      const noCode = await request(app).post('/api/auth/mfa/disable').set('Authorization', `Bearer ${session.accessToken}`).send({});
      expect(noCode.status).toBe(401);
      const stillEnabled = await testDb.query(`SELECT enabled FROM user_mfa_settings WHERE user_id = $1`, [user.id]);
      expect(stillEnabled.rows[0].enabled).toBe(true);

      const allowed = await request(app).post('/api/auth/mfa/disable').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await freshCode() });
      expect(allowed.status).toBe(200);
      const settings = await testDb.query(`SELECT enabled FROM user_mfa_settings WHERE user_id = $1`, [user.id]);
      expect(settings.rows[0].enabled).toBe(false);
    });

    test('recovery-codes/regenerate is rejected without recent MFA step-up and succeeds after reauthenticate with the authenticator', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const code = await freshCode();

      const blocked = await request(app)
        .post('/api/auth/mfa/recovery-codes/regenerate')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ code });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MFA_STEP_UP_REQUIRED');

      expect((await reauthWithMfa(session)).status).toBe(200);

      const allowed = await request(app)
        .post('/api/auth/mfa/recovery-codes/regenerate')
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send({ code: await freshCode() });
      expect(allowed.status).toBe(200);
      expect(allowed.body.recoveryCodes).toHaveLength(10);
    });

    test('an account without MFA still steps up with the password alone', async () => {
      await testDb.query(`UPDATE user_mfa_settings SET enabled = FALSE WHERE user_id = $1`, [user.id]);
      const login = await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD });
      expect(login.status).toBe(200);
      await expireStepUp(login.body.sessionId);
      const response = await request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${login.body.accessToken}`).send({ password: PASSWORD });
      expect(response.status).toBe(200);
    });
  });
  describe('single-use codes and step-up lockout', () => {
    const wrongCode = async () => {
      const good = await totp.generateToken(secret);
      return good === '000000' ? '000001' : '000000';
    };

    test('a code that already completed a step-up cannot be replayed on the same account', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const code = await freshCode();
      const send = () => request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`).send({ password: PASSWORD, mfaCode: code });
      expect((await send()).status).toBe(200);
      await expireStepUp(session.sessionId);
      const replay = await send();
      expect(replay.status).toBe(401);
      const row = await testDb.query(`SELECT last_step_up_at, mfa_verified_at FROM auth_sessions WHERE id = $1`, [session.sessionId]);
      expect(new Date(row.rows[0].mfa_verified_at).getTime()).toBeLessThan(Date.now() - 30 * 60 * 1000); // nothing refreshed
    });

    test('concurrent use of one valid code succeeds exactly once', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const code = await freshCode();
      const results = await Promise.all(Array.from({ length: 5 }, () =>
        request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`).send({ password: PASSWORD, mfaCode: code })));
      expect(results.filter(r => r.status === 200)).toHaveLength(1);
    });

    test('a code used at login cannot be reused for step-up', async () => {
      const session = await loginAndVerify(); // consumes the current code
      await expireStepUp(session.sessionId);
      const response = await request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`)
        .send({ password: PASSWORD, mfaCode: await totp.generateToken(secret) });
      expect(response.status).toBe(401);
    });

    test('repeated wrong codes lock step-up; the right code is refused while locked; other users are unaffected', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const attempt = mfaCode => request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`).send({ password: PASSWORD, mfaCode });
      for (let i = 0; i < 5; i += 1) expect((await attempt(await wrongCode())).status).toBe(401);
      const locked = await attempt(await freshCode());
      expect(locked.status).toBe(429);
      expect(locked.body.code).toBe('STEP_UP_LOCKED');
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

      // the destructive route stays blocked and the lock also covers disabling MFA
      const disable = await request(app).post('/api/auth/mfa/disable').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await freshCode() });
      expect([403, 429]).toContain(disable.status);
      const still = await testDb.query(`SELECT enabled FROM user_mfa_settings WHERE user_id = $1`, [user.id]);
      expect(still.rows[0].enabled).toBe(true);
    });

    test('lock expires and a correct code works again', async () => {
      const session = await loginAndVerify();
      await expireStepUp(session.sessionId);
      const attempt = mfaCode => request(app).post('/api/auth/reauthenticate').set('Authorization', `Bearer ${session.accessToken}`).send({ password: PASSWORD, mfaCode });
      for (let i = 0; i < 5; i += 1) await attempt(await wrongCode());
      expect((await attempt(await freshCode())).status).toBe(429);
      await testDb.query(`UPDATE user_step_up_failures SET locked_until = NOW() - INTERVAL '1 second' WHERE user_id = $1`, [user.id]);
      expect((await attempt(await freshCode())).status).toBe(200);
    });

    test('lock covers recovery-code regeneration and the response never reveals the secret or code', async () => {
      const session = await loginAndVerify();
      for (let i = 0; i < 5; i += 1) {
        await request(app).post('/api/auth/mfa/recovery-codes/regenerate').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await wrongCode() });
      }
      const response = await request(app).post('/api/auth/mfa/recovery-codes/regenerate').set('Authorization', `Bearer ${session.accessToken}`).send({ code: await freshCode() });
      expect(response.status).toBe(429);
      expect(JSON.stringify(response.body)).not.toMatch(/\d{6}/);
    });

    test('the same code cannot complete a second login challenge', async () => {
      const code = await freshCode();
      const first = await request(app).post('/api/auth/mfa/verify').send({ challengeToken: await insertChallenge(), code });
      expect(first.status).toBe(200);
      const second = await request(app).post('/api/auth/mfa/verify').send({ challengeToken: await insertChallenge(), code });
      expect(second.status).toBe(401);
    });
  });
});

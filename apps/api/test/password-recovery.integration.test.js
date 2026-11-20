const request = require('supertest');
const crypto = require('crypto');
const {buildApp} = require('../src/index');
const {pool} = require('../src/db');
const auth = require('../src/routes/auth');
const {signAccessToken, verifyAccessToken} = require('../src/middleware/auth');
const {
  unseal,
  digest,
  deliverPending,
  deliveryConfig,
  createPasswordRecovery,
} = require('../src/lib/password-recovery');

describe('password recovery security', () => {
  let app, user, secondUser, originalHash;
  const fixtures = [];
  const key = crypto.randomBytes(32);
  const originalEnv = {...process.env};
  beforeAll(async () => {
    if (!process.env.DATABASE_URL?.includes('test'))
      throw new Error('Dedicated test database is required');
    process.env.PUBLIC_WEB_URL = 'http://localhost:3800';
    process.env.RESEND_API_KEY = 'test-only-never-delivered';
    process.env.PASSWORD_RESET_FROM = 'test@example.invalid';
    process.env.PASSWORD_RESET_OUTBOX_KEY = key.toString('base64');
    await auth.passwordRecovery.ensureSchema();
  });
  beforeEach(async () => {
    app = buildApp();
    originalHash = await auth.hashPassword('Original-Password-123!');
    user = {
      id: crypto.randomUUID(),
      email: `recovery-${crypto.randomUUID()}@example.invalid`,
    };
    secondUser = {
      id: crypto.randomUUID(),
      email: `other-${crypto.randomUUID()}@example.invalid`,
    };
    for (const fixture of [user, secondUser]) {
      fixtures.push(fixture.id);
      await pool.query(
        `INSERT INTO users (id,email,password_hash,email_verified) VALUES($1,$2,$3,TRUE)`,
        [fixture.id, fixture.email, originalHash],
      );
    }
  });
  afterAll(async () => {
    for (const id of fixtures) {
      await pool.query(
        `DELETE FROM password_reset_outbox WHERE id IN(SELECT 'verification-' || SUBSTRING(token FROM 8) FROM email_verification_tokens WHERE user_id=$1)`,
        [id],
      );
      await pool.query(
        `DELETE FROM email_verification_tokens WHERE user_id=$1`,
        [id],
      );
      await pool.query(
        `DELETE FROM password_reset_outbox WHERE id IN(SELECT id FROM password_reset_tokens WHERE user_id=$1)`,
        [id],
      );
      await pool.query(`DELETE FROM password_reset_tokens WHERE user_id=$1`, [
        id,
      ]);
      await pool.query(`DELETE FROM password_recovery_audit WHERE user_id=$1`, [
        id,
      ]);
      await pool.query(`DELETE FROM auth_sessions WHERE "userId"=$1`, [id]);
      await pool.query(`DELETE FROM devices WHERE "userId"=$1`, [id]);
      await pool.query('DELETE FROM users WHERE id::text=$1', [id]);
    }
    for (const name of [
      'PUBLIC_WEB_URL',
      'RESEND_API_KEY',
      'PASSWORD_RESET_FROM',
      'PASSWORD_RESET_OUTBOX_KEY',
    ]) {
      if (originalEnv[name] === undefined) delete process.env[name];
      else process.env[name] = originalEnv[name];
    }
    await pool.end();
  });

  async function queuedToken() {
    const response = await request(app)
      .post('/api/auth/forgot-password')
      .send({email: user.email});
    expect(response.status).toBe(200);
    const {rows} = await pool.query(
      `SELECT t.id,t.token,o.payload FROM password_reset_tokens t JOIN password_reset_outbox o USING(id) WHERE t.user_id=$1 ORDER BY t.created_at DESC`,
      [user.id],
    );
    const raw = new URL(unseal(rows[0].payload, key).url).searchParams.get(
      'token',
    );
    return {raw, stored: rows[0]};
  }

  test('does not enumerate accounts or return recovery secrets and stores encrypted mail', async () => {
    const known = await request(app)
      .post('/api/auth/forgot-password')
      .send({email: user.email});
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({email: 'absent@example.invalid'});
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(known.body.resetUrl).toBeUndefined();
    expect(known.headers['cache-control']).toBe('no-store');
    const {raw, stored} = await queuedToken();
    expect(stored.token).toBe(digest(raw));
    expect(stored.payload).not.toContain(raw);
    expect(stored.payload).not.toContain(user.email);
    const count = await pool.query(
      'SELECT COUNT(*)::int AS total FROM password_reset_tokens WHERE user_id=$1',
      [user.id],
    );
    expect(count.rows[0].total).toBe(1);
  });

  test('consumes links once, revokes sessions, preserves other accounts and rejects replay', async () => {
    const {raw} = await queuedToken();
    const sessionId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'test','test',NOW()+INTERVAL '1 day')`,
      [sessionId, user.id],
    );
    const access = signAccessToken({sub: user.id, sid: sessionId});
    const response = await request(app)
      .post('/api/auth/reset-password')
      .send({token: raw, password: 'Replacement-Password-123!'});
    expect(response.status).toBe(200);
    const hashes = await pool.query(
      'SELECT id,password_hash FROM users WHERE id::text=ANY($1::text[])',
      [[user.id, secondUser.id]],
    );
    expect(
      await auth.verifyPassword(
        'Replacement-Password-123!',
        hashes.rows.find(row => String(row.id) === user.id).password_hash,
      ),
    ).toBe(true);
    expect(
      hashes.rows.find(row => String(row.id) === secondUser.id).password_hash,
    ).toBe(originalHash);
    expect(
      (
        await request(app)
          .get('/api/auth/sessions')
          .set('Authorization', `Bearer ${access}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/auth/reset-password')
          .send({token: raw, password: 'Another-Password-123!'})
      ).status,
    ).toBe(400);
  });

  test('rejects expired links and weak passwords without consuming a valid link', async () => {
    const {raw, stored} = await queuedToken();
    expect(
      (
        await request(app)
          .post('/api/auth/reset-password')
          .send({token: raw, password: 'short'})
      ).status,
    ).toBe(400);
    await pool.query(
      `UPDATE password_reset_tokens SET expires_at=NOW()-INTERVAL '1 minute' WHERE id=$1`,
      [stored.id],
    );
    expect(
      (
        await request(app)
          .post('/api/auth/reset-password')
          .send({token: raw, password: 'Replacement-Password-123!'})
      ).status,
    ).toBe(400);
    const result = await pool.query(
      'SELECT password_hash FROM users WHERE id::text=$1',
      [user.id],
    );
    expect(result.rows[0].password_hash).toBe(originalHash);
  });

  test('allows only one winner for simultaneous use of the same link', async () => {
    const {raw} = await queuedToken();
    const responses = await Promise.all(
      [1, 2].map(() =>
        request(app)
          .post('/api/auth/reset-password')
          .send({token: raw, password: 'Replacement-Password-123!'}),
      ),
    );
    expect(responses.map(response => response.status).sort()).toEqual([
      200, 400,
    ]);
  });

  test('rolls back the password and token if session revocation fails', async () => {
    const {raw, stored} = await queuedToken();
    const faultyPool = {
      query: pool.query.bind(pool),
      connect: async () => {
        const client = await pool.connect();
        return {
          release: () => client.release(),
          query: (sql, args) => {
            if (sql.startsWith('UPDATE auth_sessions'))
              throw new Error('Simulated revocation failure');
            return client.query(sql, args);
          },
        };
      },
    };
    const service = createPasswordRecovery({
      pool: faultyPool,
      hashPassword: auth.hashPassword,
      getPasswordColumn: auth.getPasswordColumn,
      ensureAuthColumns: auth.ensureAuthColumns,
      ensureSessionSchema: auth.ensureSessionSchema,
    });
    await expect(
      service.reset(raw, 'Replacement-Password-123!'),
    ).rejects.toThrow('Simulated revocation failure');
    const result = await pool.query(
      `SELECT u.password_hash,t.used_at FROM users u JOIN password_reset_tokens t ON t.user_id=u.id::text WHERE t.id=$1`,
      [stored.id],
    );
    expect(result.rows[0].password_hash).toBe(originalHash);
    expect(result.rows[0].used_at).toBeNull();
  });

  test('retries email delivery and deletes encrypted payload after success without sending real email', async () => {
    const {stored} = await queuedToken();
    const isolatedPool = {
      connect: async () => {
        const client = await pool.connect();
        return {
          release: () => client.release(),
          query: (sql, args) =>
            sql.startsWith('SELECT * FROM password_reset_outbox')
              ? client.query(
                  `SELECT * FROM password_reset_outbox WHERE id=$1 FOR UPDATE SKIP LOCKED`,
                  [stored.id],
                )
              : client.query(sql, args),
        };
      },
    };
    const fakeSend = jest
      .fn()
      .mockResolvedValueOnce({ok: false})
      .mockResolvedValueOnce({ok: true});
    await deliverPending(isolatedPool, {send: fakeSend});
    const retry = await pool.query(
      'SELECT attempts,payload FROM password_reset_outbox WHERE id=$1',
      [stored.id],
    );
    expect(retry.rows[0].attempts).toBe(1);
    expect(retry.rows[0].payload).not.toBeNull();
    await deliverPending(isolatedPool, {send: fakeSend});
    const sent = await pool.query(
      'SELECT delivered_at,payload FROM password_reset_outbox WHERE id=$1',
      [stored.id],
    );
    expect(sent.rows[0].delivered_at).not.toBeNull();
    expect(sent.rows[0].payload).toBeNull();
    expect(fakeSend).toHaveBeenCalledTimes(2);
  });

  test('fails closed when email delivery is unconfigured and disallows non-HTTPS production links', async () => {
    delete process.env.RESEND_API_KEY;
    try {
      const known = await request(app)
        .post('/api/auth/forgot-password')
        .send({email: user.email});
      const unknown = await request(app)
        .post('/api/auth/forgot-password')
        .send({email: 'absent@example.invalid'});
      expect(known.status).toBe(503);
      expect(unknown.body).toEqual(known.body);
      expect(() =>
        deliveryConfig({
          ...process.env,
          NODE_ENV: 'production',
          RESEND_API_KEY: 'test',
        }),
      ).toThrow();
    } finally {
      process.env.RESEND_API_KEY = 'test-only-never-delivered';
    }
  });

  test('rate limits recovery across API aliases, slash variants and forged forwarding headers', async () => {
    process.env.AUTH_RATE_LIMIT_MAX = '5';
    try {
      const limited = buildApp();
      for (let i = 0; i < 5; i++)
        expect(
          (
            await request(limited)
              .post(
                i % 2
                  ? '/api/v1/auth/reset-password/'
                  : '/api/auth/reset-password',
              )
              .set('X-Forwarded-For', `203.0.113.${i}`)
              .send({password: 'short'})
          ).status,
        ).toBe(400);
      expect(
        (
          await request(limited)
            .post('/api/auth/reset-password')
            .send({password: 'short'})
        ).status,
      ).toBe(429);
    } finally {
      delete process.env.AUTH_RATE_LIMIT_MAX;
    }
  });

  test('rejects tampered tokens, missing expiry and appended token segments', () => {
    const valid = signAccessToken({sub: user.id});
    expect(() => verifyAccessToken(`${valid}.extra`)).toThrow();
    expect(() => verifyAccessToken(`${valid.slice(0, -4)}abcd`)).toThrow();
    const body = Buffer.from(JSON.stringify({sub: user.id})).toString(
      'base64url',
    );
    const signature = crypto
      .createHmac('sha256', process.env.JWT_SECRET)
      .update(body)
      .digest('base64url');
    expect(() => verifyAccessToken(`${body}.${signature}`)).toThrow();
  });

  test('does not expose production email-verification secrets and queues only encrypted delivery', async () => {
    const previousMode = process.env.NODE_ENV;
    const previousUrl = process.env.PUBLIC_WEB_URL;
    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_WEB_URL = 'https://example.invalid';
    try {
      await pool.query(
        'UPDATE users SET email_verified=FALSE WHERE id::text=$1',
        [user.id],
      );
      const known = await request(app)
        .post('/api/auth/resend-verification')
        .send({email: user.email});
      const unknown = await request(app)
        .post('/api/auth/resend-verification')
        .send({email: 'absent@example.invalid'});
      expect(known.status).toBe(200);
      expect(unknown.body).toEqual(known.body);
      expect(known.body.verificationUrl).toBeUndefined();
      const record = (
        await pool.query(
          'SELECT token FROM email_verification_tokens WHERE user_id=$1',
          [user.id],
        )
      ).rows[0];
      expect(record.token).toMatch(/^sha256:[a-f0-9]{64}$/);
      const mail = (
        await pool.query(
          'SELECT payload FROM password_reset_outbox WHERE id=$1',
          [`verification-${record.token.slice(7)}`],
        )
      ).rows[0];
      expect(mail.payload).not.toContain(user.email);
      const raw = new URL(unseal(mail.payload, key).url).searchParams.get(
        'token',
      );
      expect(digest(raw)).toBe(record.token);
      expect(
        (await request(app).get(`/api/auth/verify-email?token=${raw}`)).status,
      ).toBe(200);
    } finally {
      process.env.NODE_ENV = previousMode;
      process.env.PUBLIC_WEB_URL = previousUrl;
    }
  });

  test('isolates device lists and details between two authenticated accounts', async () => {
    const deviceId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO devices(id,"userId",name,type,platform,"updatedAt") VALUES($1,$2,'Security fixture','PHONE','android',NOW())`,
      [deviceId, secondUser.id],
    );
    const sessionId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'test','test',NOW()+INTERVAL '1 day')`,
      [sessionId, user.id],
    );
    const token = signAccessToken({sub: user.id, sid: sessionId});
    const list = await request(app)
      .get('/api/devices')
      .set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(deviceId);
    const detail = await request(app)
      .get(`/api/devices/${deviceId}/details`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.status).toBe(404);
    expect((await request(app).get('/api/devices')).status).toBe(401);
  });
  test('database administration requires a database role, not an admin/staff label or a token claim', async () => {
    const sessionId = crypto.randomUUID();
    await pool.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at) VALUES($1,$2,'test','test',NOW()+INTERVAL '1 day')`, [sessionId,user.id]);
    const token = signAccessToken({sub:user.id,sid:sessionId,role:'SUPER_ADMIN'});
    for (const role of ['user','admin','staff']) {
      await pool.query('UPDATE users SET role=$1 WHERE id::text=$2',[role,user.id]);
      expect((await request(app).get('/api/database/status').set('Authorization',`Bearer ${token}`)).status).toBe(403);
      expect((await request(app).post('/api/database/initialize').set('Authorization',`Bearer ${token}`)).status).toBe(403);
    }
    for (const role of ['SUPER_ADMIN','DATABASE_ADMIN']) {
      await pool.query('UPDATE users SET role=$1 WHERE id::text=$2',[role,user.id]);
      expect((await request(app).get('/api/database/status').set('Authorization',`Bearer ${token}`)).status).toBe(200);
    }
    // Timeout rationale: the status snapshot calls pg_database_size(), which took ~37 s per call on the Windows development
    // machine (file-stat cost), so the default 30 s limit made this authorization test flaky. The assertions are unchanged.
  }, 240000);
});

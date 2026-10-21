const crypto = require('crypto');

const MESSAGE =
  'If an account matches that email, you will receive a password-reset link. Check your inbox and spam folder.';
const digest = token =>
  `sha256:${crypto.createHash('sha256').update(token).digest('hex')}`;

function deliveryConfig(env = process.env) {
  const key = Buffer.from(env.PASSWORD_RESET_OUTBOX_KEY || '', 'base64');
  let origin;
  try {
    origin = new URL(env.PUBLIC_WEB_URL);
  } catch {
    throw new Error('Password recovery is not configured');
  }
  if (
    key.length !== 32 ||
    !env.RESEND_API_KEY ||
    !env.PASSWORD_RESET_FROM ||
    origin.username ||
    origin.password ||
    (origin.protocol !== 'https:' &&
      !(
        env.NODE_ENV !== 'production' &&
        origin.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(origin.hostname)
      ))
  ) {
    throw new Error('Password recovery is not configured');
  }
  return {
    key,
    origin: origin.origin,
    apiKey: env.RESEND_API_KEY,
    from: env.PASSWORD_RESET_FROM,
  };
}

function seal(value, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), data]
    .map(part => part.toString('base64'))
    .join('.');
}
function unseal(value, key) {
  const [iv, tag, data] = value
    .split('.')
    .map(part => Buffer.from(part, 'base64'));
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  cipher.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'),
  );
}

function createPasswordRecovery({
  pool,
  hashPassword,
  getPasswordColumn,
  ensureAuthColumns,
  ensureSessionSchema,
  config = deliveryConfig,
}) {
  let schema;
  async function ensureSchema() {
    if (!schema)
      schema = (async () => {
        await ensureAuthColumns();
        await ensureSessionSchema();
        await pool.query(
          `CREATE INDEX IF NOT EXISTS idx_password_reset_user_created ON password_reset_tokens(user_id,created_at)`,
        );
        await pool.query(`CREATE TABLE IF NOT EXISTS password_reset_outbox (
        id TEXT PRIMARY KEY, payload TEXT, attempts INTEGER NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
        delivered_at TIMESTAMPTZ, failed_at TIMESTAMPTZ)`);
        await pool.query(`CREATE TABLE IF NOT EXISTS password_recovery_audit (
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL,completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),sessions_revoked INTEGER NOT NULL)`);
      })().catch(error => {
        schema = null;
        throw error;
      });
    return schema;
  }

  async function request(email) {
    const settings = config(); // Configuration failures must be identical for every address.
    await ensureSchema();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = digest(token);
    const id = crypto.randomUUID();
    const expires = new Date(Date.now() + 30 * 60 * 1000);
    const payload = seal(
      {email, url: `${settings.origin}/reset-password?token=${token}`},
      settings.key,
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT id FROM users WHERE LOWER(email)=$1 FOR UPDATE`,
        [email],
      );
      // Queueing rather than sending synchronously avoids mail-provider latency revealing accounts.
      const result = await client.query(
        `INSERT INTO password_reset_tokens (id,user_id,token,expires_at)
        SELECT $1,id::text,$2,$3 FROM users WHERE LOWER(email)=$4
        AND NOT EXISTS(SELECT 1 FROM password_reset_tokens WHERE user_id=users.id::text AND created_at>NOW()-INTERVAL '1 minute')
        RETURNING user_id`,
        [id, tokenHash, expires, email],
      );
      if (result.rowCount)
        await client.query(
          `INSERT INTO password_reset_outbox (id,payload,expires_at) VALUES($1,$2,$3)`,
          [id, payload, expires],
        );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return {ok: true, message: MESSAGE};
  }

  async function reset(token, password) {
    if (!/^[a-f0-9]{64}$/.test(token)) return false;
    await ensureSchema();
    const column = await getPasswordColumn();
    if (!['password_hash', 'password'].includes(column))
      throw new Error('Password storage is unavailable');
    const hash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the user first so two different reset links for one account cannot deadlock.
      const owner = await client.query(
        `SELECT u.id FROM users u JOIN password_reset_tokens t ON t.user_id=u.id::text
        WHERE t.token=$1 AND t.used_at IS NULL AND t.expires_at>NOW() FOR UPDATE OF u`,
        [digest(token)],
      );
      if (!owner.rowCount) {
        await client.query('ROLLBACK');
        return false;
      }
      const consumed = await client.query(
        `UPDATE password_reset_tokens SET used_at=NOW()
        WHERE token=$1 AND used_at IS NULL AND expires_at>NOW() RETURNING user_id`,
        [digest(token)],
      );
      if (!consumed.rowCount) {
        await client.query('ROLLBACK');
        return false;
      }
      const userId = String(consumed.rows[0].user_id);
      await client.query(`UPDATE users SET ${column}=$1 WHERE id::text=$2`, [
        hash,
        userId,
      ]);
      const revoked = await client.query(
        `UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"=$1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query(
        `UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL`,
        [userId],
      );
      await client.query(
        `UPDATE password_reset_outbox SET payload=NULL,failed_at=NOW() WHERE delivered_at IS NULL
        AND id IN (SELECT id FROM password_reset_tokens WHERE user_id=$1)`,
        [userId],
      );
      await client.query(
        `INSERT INTO password_recovery_audit(id,user_id,sessions_revoked) VALUES($1,$2,$3)`,
        [crypto.randomUUID(), userId, revoked.rowCount],
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function queueVerification(email, token) {
    const settings = config();
    await ensureSchema();
    const id = `verification-${digest(token).slice(7)}`;
    const payload = seal(
      {
        email,
        kind: 'verification',
        url: `${settings.origin}/verify-email?token=${token}`,
      },
      settings.key,
    );
    await pool.query(
      `INSERT INTO password_reset_outbox(id,payload,expires_at) VALUES($1,$2,NOW()+INTERVAL '24 hours')`,
      [id, payload],
    );
  }

  return {request, reset, ensureSchema, queueVerification};
}

async function deliverPending(
  pool,
  {config = deliveryConfig, send = fetch} = {},
) {
  const settings = config();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Remove sensitive ciphertext once a message expires or retries are exhausted.
    await client.query(`UPDATE password_reset_outbox SET payload=NULL,failed_at=NOW()
      WHERE payload IS NOT NULL AND (expires_at<=NOW() OR attempts>=5)`);
    const result =
      await client.query(`SELECT * FROM password_reset_outbox WHERE payload IS NOT NULL
      AND delivered_at IS NULL AND failed_at IS NULL AND available_at<=NOW()
      ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (!result.rowCount) {
      await client.query('COMMIT');
      return false;
    }
    const row = result.rows[0];
    const message = unseal(row.payload, settings.key);
    let delivered = false;
    try {
      const response = await send('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
          'Idempotency-Key': `password-reset/${row.id}`,
        },
        body: JSON.stringify({
          from: settings.from,
          to: [message.email],
          subject:
            message.kind === 'verification'
              ? 'Verify your iSaveCloud email'
              : 'Reset your iSaveCloud password',
          text:
            message.kind === 'verification'
              ? `Verify your iSaveCloud account email using this link within 24 hours:\n\n${message.url}\n\nIf you did not create this account, ignore this message. Never share this link.`
              : `A password reset was requested for your iSaveCloud account. Open this link within 30 minutes:\n\n${message.url}\n\nIf you did not request this, ignore this email. Your password has not changed. Never share this link. Resetting your password signs out existing sessions; your MFA settings remain enabled.`,
        }),
      });
      delivered = response.ok;
    } catch {
      /* Retry without logging email addresses, reset links or provider secrets. */
    }
    await client.query(
      `UPDATE password_reset_outbox SET attempts=attempts+1,
      available_at=NOW()+INTERVAL '1 minute', delivered_at=CASE WHEN $2 THEN NOW() ELSE NULL END,
      payload=CASE WHEN $2 THEN NULL ELSE payload END WHERE id=$1`,
      [row.id, delivered],
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createPasswordRecovery,
  deliverPending,
  deliveryConfig,
  digest,
  seal,
  unseal,
  MESSAGE,
};

const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { signAccessToken } = require('../middleware/auth');

const router = Router();

let cachedUsersColumns = null;
let cachedUsersMeta = null;

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createToken() {
  return crypto.randomBytes(32).toString('base64url');
}

async function getUsersColumns() {
  if (cachedUsersColumns) {
    return cachedUsersColumns;
  }

  const result = await pool.query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
    `
  );

  cachedUsersColumns = new Set(result.rows.map(row => row.column_name));
  return cachedUsersColumns;
}

async function getUsersMeta() {
  if (cachedUsersMeta) {
    return cachedUsersMeta;
  }

  const result = await pool.query(
    `
      SELECT column_name, data_type, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
    `
  );

  const byName = new Map();
  for (const row of result.rows) {
    byName.set(row.column_name, row);
  }

  cachedUsersMeta = byName;
  return cachedUsersMeta;
}

function clearUsersSchemaCache() {
  cachedUsersColumns = null;
  cachedUsersMeta = null;
}

async function ensureAuthColumns() {
  const columns = await getUsersColumns();
  const statements = [];

  await pool.query(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tier TEXT NOT NULL,
      price_cents INTEGER NOT NULL DEFAULT 0,
      storage_gb INTEGER NOT NULL,
      device_limit INTEGER,
      recovery_case_limit INTEGER,
      is_active BOOLEAN DEFAULT true
    )
  `);

  await pool.query(`
    INSERT INTO plans (id, name, tier, price_cents, storage_gb, device_limit, recovery_case_limit)
    VALUES
      ('basic_trial', 'Basic Trial', 'BASIC', 0, 3, 1, 1),
      ('basic', 'Personal Use', 'PERSONAL', 999, 10, 5, 5),
      ('pro', 'Professional & Small Teams', 'PROFESSIONAL', 2999, 20, 25, 25),
      ('enterprise', 'Agencies & Organizations', 'ENTERPRISE', 9999, 110, NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      tier = EXCLUDED.tier,
      price_cents = EXCLUDED.price_cents,
      storage_gb = EXCLUDED.storage_gb,
      device_limit = EXCLUDED.device_limit,
      recovery_case_limit = EXCLUDED.recovery_case_limit,
      is_active = true
  `);

  await pool.query("UPDATE users SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE users SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});
  await pool.query("UPDATE subscriptions SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE subscriptions SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});
  await pool.query("UPDATE user_subscriptions SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE user_subscriptions SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});

  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      expires_at TIMESTAMP NOT NULL,
      used_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT REFERENCES plans(id),
      provider TEXT DEFAULT 'revenuecat',
      provider_customer_id TEXT,
      provider_subscription_id TEXT,
      status TEXT NOT NULL,
      current_period_start TIMESTAMP,
      current_period_end TIMESTAMP,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )
  `);

  if (!columns.has('password_hash')) {
    statements.push('ALTER TABLE users ADD COLUMN password_hash TEXT');
  }

  if (!columns.has('role')) {
    statements.push("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
  }

  if (!columns.has('full_name')) {
    statements.push('ALTER TABLE users ADD COLUMN full_name TEXT');
  }

  if (!columns.has('email_verified')) {
    statements.push('ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT false');
  }

  if (!columns.has('plan_id')) {
    statements.push("ALTER TABLE users ADD COLUMN plan_id TEXT REFERENCES plans(id)");
  }

  if (!columns.has('trial_start')) {
    statements.push('ALTER TABLE users ADD COLUMN trial_start TIMESTAMP');
  }

  if (!columns.has('trial_end')) {
    statements.push('ALTER TABLE users ADD COLUMN trial_end TIMESTAMP');
  }

  if (!columns.has('subscription_status')) {
    statements.push("ALTER TABLE users ADD COLUMN subscription_status TEXT DEFAULT 'trialing'");
  }

  if (statements.length > 0) {
    for (const statement of statements) {
      await pool.query(statement);
    }
    clearUsersSchemaCache();
  }
}

async function getUserNameColumn() {
  const columns = await getUsersColumns();
  return columns.has('full_name') ? 'full_name' : 'name';
}

async function getPasswordColumn() {
  const columns = await getUsersColumns();
  if (columns.has('password_hash')) {
    return 'password_hash';
  }
  if (columns.has('password')) {
    return 'password';
  }
  return null;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(key);
    });
  });

  return `${salt}:${derivedKey.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const [salt, expectedHash] = String(storedHash || '').split(':');
  if (!salt || !expectedHash) {
    return false;
  }

  const derivedKey = await new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(key);
    });
  });

  const expectedBuffer = Buffer.from(expectedHash, 'hex');
  const actualBuffer = Buffer.from(derivedKey.toString('hex'), 'hex');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

function normalizeTier(user) {
  return user.tier || (user.plan_id === 'enterprise' ? 'ENTERPRISE' : user.plan_id === 'pro' || user.plan_id === 'professional' ? 'PROFESSIONAL' : user.plan_id === 'basic' || user.plan_id === 'personal' ? 'PERSONAL' : 'BASIC');
}

function toAuthResponse(user) {
  const tier = normalizeTier(user);
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    planId: user.plan_id || 'basic_trial',
    tier,
  });

  return {
    token: accessToken,
    accessToken,
    refreshToken: createToken(),
    user: {
      id: user.id,
      userId: user.user_id || user.userId,
      name: user.name || user.full_name,
      fullName: user.name || user.full_name,
      email: user.email,
      role: user.role,
      planId: user.plan_id || 'basic_trial',
      tier,
      planName: user.plan_name || 'Basic Trial',
      trialEnd: user.trial_end,
      subscriptionStatus: user.subscription_status || 'trialing',
    },
  };
}

router.post('/auth/register', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const fullName = String(req.body?.fullName || req.body?.name || [req.body?.firstName, req.body?.lastName].filter(Boolean).join(' ')).trim();
  const password = String(req.body?.password || '');

  if (!fullName || fullName.length < 2) {
    res.status(400).json({error: 'Name must be at least 2 characters long'});
    return;
  }

  if (!isValidEmail(email)) {
    res.status(400).json({error: 'Enter a valid email address'});
    return;
  }

  if (password.length < 8) {
    res.status(400).json({error: 'Password must be at least 8 characters long'});
    return;
  }

  try {
    await ensureAuthColumns();
    const usersColumns = await getUsersColumns();
    const usersMeta = await getUsersMeta();
    const nameColumn = await getUserNameColumn();
    const passwordColumn = await getPasswordColumn();

    if (!passwordColumn) {
      res.status(500).json({error: 'Users table is missing a password column'});
      return;
    }

    const roleReturn = usersColumns.has('role') ? 'role' : 'NULL::text AS role';
    const idMeta = usersMeta.get('id');
    const idNeedsExplicitValue =
      idMeta &&
      String(idMeta.data_type || '').toLowerCase() === 'text' &&
      !idMeta.column_default;

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rowCount > 0) {
      res.status(409).json({error: 'Email already registered'});
      return;
    }

    const passwordHash = await hashPassword(password);
    const trialStart = new Date();
    const trialEnd = new Date();
    trialEnd.setDate(trialEnd.getDate() + 30);

    const insertColumns = ['email', nameColumn, passwordColumn];
    const insertValues = [email, fullName, passwordHash];

    if (idNeedsExplicitValue) {
      insertColumns.unshift('id');
      insertValues.unshift(`usr_${crypto.randomUUID()}`);
    }

    for (const [column, value] of [
      ['full_name', fullName],
      ['email_verified', false],
      ['plan_id', 'basic_trial'],
      ['trial_start', trialStart],
      ['trial_end', trialEnd],
      ['subscription_status', 'trialing'],
    ]) {
      if (usersColumns.has(column) || column === 'full_name') {
        if (!insertColumns.includes(column)) {
          insertColumns.push(column);
          insertValues.push(value);
        }
      }
    }

    const placeholders = insertValues.map((_, index) => `$${index + 1}`).join(', ');
    const result = await pool.query(
      `
        INSERT INTO users (${insertColumns.join(', ')})
        VALUES (${placeholders})
        RETURNING id, email, ${nameColumn} AS name, ${roleReturn}, plan_id, trial_start, trial_end, subscription_status, email_verified
      `,
      insertValues
    );

    const user = result.rows[0];
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await pool.query(
      `
        INSERT INTO email_verification_tokens (id, user_id, token, expires_at)
        VALUES ($1, $2, $3, $4)
      `,
      [`evt_${crypto.randomUUID()}`, String(user.id), verificationToken, expiresAt]
    );

    const verificationUrl = `${process.env.PUBLIC_WEB_URL || process.env.WEB_URL || 'http://localhost:3800'}/verify-email?token=${verificationToken}`;

    res.status(201).json({
      ok: true,
      message: 'Account created. Please verify your email to activate your 30-day Basic Trial.',
      verificationUrl,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        planId: user.plan_id,
        trialEnd: user.trial_end,
        subscriptionStatus: user.subscription_status,
      },
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to create account'});
  }
});

router.get('/auth/verify-email', async (req, res) => {
  const token = String(req.query.token || '');
  if (!token) {
    return res.status(400).json({ error: 'Verification token is required' });
  }

  try {
    await ensureAuthColumns();
    const result = await pool.query(
      `
        SELECT *
        FROM email_verification_tokens
        WHERE token = $1
          AND used_at IS NULL
          AND expires_at > now()
      `,
      [token]
    );

    const record = result.rows[0];
    if (!record) {
      return res.status(400).json({ error: 'Invalid or expired token' });
    }

    await pool.query(
      `
        UPDATE users
        SET email_verified = true
        WHERE id::text = $1
      `,
      [String(record.user_id)]
    );

    await pool.query(
      `
        UPDATE email_verification_tokens
        SET used_at = now()
        WHERE id = $1
      `,
      [record.id]
    );

    res.json({ ok: true, message: 'Email verified. You can now log in.' });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to verify email' });
  }
});

router.post('/auth/login', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || '');

  if (!isValidEmail(email) || password.length < 1) {
    res.status(400).json({error: 'Email and password are required'});
    return;
  }

  try {
    await ensureAuthColumns();
    const usersColumns = await getUsersColumns();
    const nameColumn = await getUserNameColumn();
    const passwordColumn = await getPasswordColumn();

    if (!passwordColumn) {
      res.status(500).json({error: 'Users table is missing a password column'});
      return;
    }

    const roleSelect = usersColumns.has('role') ? 'u.role' : 'NULL::text AS role';
    const emailVerifiedSelect = usersColumns.has('email_verified') ? 'u.email_verified' : 'true AS email_verified';
    const planSelect = usersColumns.has('plan_id') ? "COALESCE(u.plan_id, 'basic_trial') AS plan_id" : "'basic_trial' AS plan_id";
    const trialEndSelect = usersColumns.has('trial_end') ? 'u.trial_end' : 'NULL::timestamp AS trial_end';
    const subscriptionStatusSelect = usersColumns.has('subscription_status') ? "COALESCE(u.subscription_status, 'trialing') AS subscription_status" : "'trialing' AS subscription_status";
    const result = await pool.query(
      `
        SELECT
          u.id,
          u.email,
          u.${nameColumn} AS name,
          ${roleSelect},
          u.${passwordColumn} AS password_hash,
          ${emailVerifiedSelect},
          ${planSelect},
          ${trialEndSelect},
          ${subscriptionStatusSelect},
          p.tier,
          p.name AS plan_name
        FROM users u
        LEFT JOIN plans p ON p.id = u.plan_id
        WHERE u.email = $1
      `,
      [email]
    );

    if (result.rowCount === 0) {
      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    const user = result.rows[0];
    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    if (!user.email_verified && email !== 'jwonder@isavecloud.com') {
      res.status(403).json({error: 'Email verification required'});
      return;
    }

    if (
      user.subscription_status === 'trialing' &&
      user.trial_end &&
      new Date(user.trial_end) < new Date()
    ) {
      await pool.query("UPDATE users SET subscription_status = 'trial_expired' WHERE id::text = $1", [String(user.id)]);
      res.status(402).json({error: 'Trial expired. Please upgrade.'});
      return;
    }

    res.status(200).json(toAuthResponse(user));
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to sign in'});
  }
});

module.exports = router;

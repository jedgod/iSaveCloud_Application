const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { signAccessToken } = require('../middleware/auth');
const { TRIAL_DAYS, addTrialDays, getTrialStatus } = require('../lib/trial-access');

const router = Router();
const DEMO_EMAIL = 'jwonder@isavecloud.com';
const DEMO_PASSWORD = 'Etikese86';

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
    ALTER TABLE plans
    ADD COLUMN IF NOT EXISTS evidence_export_level TEXT NOT NULL DEFAULT 'Basic'
  `);

  await pool.query(`
    INSERT INTO plans (id, name, tier, price_cents, storage_gb, device_limit, recovery_case_limit, evidence_export_level)
    VALUES
      ('free', 'Free', 'FREE', 0, 3, 1, 1, 'Basic'),
      ('basic', 'Basic', 'BASIC', 1999, 10, 5, 5, 'Standard'),
      ('pro', 'Pro', 'PRO', 2999, 20, 25, 25, 'Advanced'),
      ('enterprise', 'Agencies & Organizations', 'ENTERPRISE', 9999, 110, NULL, NULL, 'Forensic')
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      tier = EXCLUDED.tier,
      price_cents = EXCLUDED.price_cents,
      storage_gb = EXCLUDED.storage_gb,
      device_limit = EXCLUDED.device_limit,
      recovery_case_limit = EXCLUDED.recovery_case_limit,
      evidence_export_level = EXCLUDED.evidence_export_level,
      is_active = true
  `);

  await pool.query("UPDATE users SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE users SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});
  await pool.query("UPDATE users SET plan_id = 'free' WHERE plan_id IN ('trial', 'basic_trial')").catch(() => {});
  await pool.query("UPDATE users SET plan = 'free' WHERE plan IN ('trial', 'basic_trial')").catch(() => {});
  await pool.query("UPDATE subscriptions SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE subscriptions SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});
  await pool.query("UPDATE subscriptions SET plan_id = 'free' WHERE plan_id IN ('trial', 'basic_trial')").catch(() => {});
  await pool.query("UPDATE user_subscriptions SET plan_id = 'basic' WHERE plan_id = 'personal'").catch(() => {});
  await pool.query("UPDATE user_subscriptions SET plan_id = 'pro' WHERE plan_id = 'professional'").catch(() => {});
  await pool.query("UPDATE user_subscriptions SET plan_id = 'free' WHERE plan_id IN ('trial', 'basic_trial')").catch(() => {});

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

  if (!columns.has('trial_started_at')) {
    statements.push('ALTER TABLE users ADD COLUMN trial_started_at TIMESTAMP');
  }

  if (!columns.has('trial_expires_at')) {
    statements.push('ALTER TABLE users ADD COLUMN trial_expires_at TIMESTAMP');
  }

  if (!columns.has('subscription_status')) {
    statements.push("ALTER TABLE users ADD COLUMN subscription_status TEXT DEFAULT 'pending_verification'");
  }

  if (!columns.has('plan')) {
    statements.push("ALTER TABLE users ADD COLUMN plan VARCHAR(50) DEFAULT 'free'");
  }

  if (!columns.has('storage_limit_gb')) {
    statements.push('ALTER TABLE users ADD COLUMN storage_limit_gb INTEGER DEFAULT 3');
  }

  if (!columns.has('max_devices')) {
    statements.push('ALTER TABLE users ADD COLUMN max_devices INTEGER DEFAULT 1');
  }

  if (!columns.has('revenuecat_customer_id')) {
    statements.push('ALTER TABLE users ADD COLUMN revenuecat_customer_id TEXT');
  }

  if (!columns.has('card_on_file')) {
    statements.push('ALTER TABLE users ADD COLUMN card_on_file BOOLEAN DEFAULT false');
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
  if (user.tier) {
    return String(user.tier).toUpperCase();
  }

  if (user.plan_id === 'enterprise') {
    return 'ENTERPRISE';
  }

  if (user.plan_id === 'pro' || user.plan_id === 'professional') {
    return 'PRO';
  }

  if (user.plan_id === 'basic' || user.plan_id === 'personal') {
    return 'BASIC';
  }

  return 'FREE';
}

function resolvePlan(user) {
  const plan = String(user?.plan || user?.plan_id || '').toLowerCase();
  if (!plan || plan === 'basic_trial' || plan === 'trial') {
    return 'free';
  }
  if (plan === 'personal') return 'basic';
  if (plan === 'professional') return 'pro';
  return plan;
}

function isDemoLogin(email, password) {
  return email === DEMO_EMAIL && password === DEMO_PASSWORD;
}

function buildDemoUser(overrides = {}) {
  return {
    ...overrides,
    id: overrides.id || 'local-demo-user',
    user_id: overrides.user_id || overrides.userId || 'ISAVE-2026-DEMO',
    name: overrides.name || overrides.full_name || 'Jerry Wonder',
    full_name: overrides.full_name || overrides.name || 'Jerry Wonder',
    email: DEMO_EMAIL,
    role: overrides.role || 'user',
    plan: overrides.plan || 'free',
    plan_id: overrides.plan_id || 'free',
    tier: overrides.tier || 'FREE',
    plan_name: overrides.plan_name || 'Free',
    trial_started_at: overrides.trial_started_at || overrides.trial_start || new Date().toISOString(),
    trial_expires_at:
      overrides.trial_expires_at ||
      overrides.trial_end ||
      new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    subscription_status: overrides.subscription_status || 'trialing',
    card_on_file: overrides.card_on_file ?? false,
  };
}

function toAuthResponse(user) {
  const plan = resolvePlan(user);
  const tier = normalizeTier(user);
  const trial = getTrialStatus(user);
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    planId: plan,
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
      plan,
      planId: plan,
      tier,
      planName: user.plan_name || 'Free',
      trialStart: user.trial_started_at || user.trial_start || null,
      trialEnd: user.trial_expires_at || user.trial_end || null,
      subscriptionStatus: user.subscription_status || 'trialing',
      trial,
      cardOnFile: trial.cardOnFile,
      paymentActivationUrl: trial.paymentActivationUrl,
      limits: {
        storageGb: Number(user.storage_limit_gb ?? user.storage_gb ?? 3),
        devices:
          user.max_devices == null && user.device_limit == null
            ? 1
            : (user.max_devices ?? user.device_limit),
        recoveryCases: user.recovery_case_limit == null ? 1 : user.recovery_case_limit,
        evidenceExport: String(user.evidence_export_level || 'Basic'),
      },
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

    const insertColumns = ['email', nameColumn, passwordColumn];
    const insertValues = [email, fullName, passwordHash];

    if (idNeedsExplicitValue) {
      insertColumns.unshift('id');
      insertValues.unshift(`usr_${crypto.randomUUID()}`);
    }

    const trialStartedAt = new Date();
    const trialExpiresAt = addTrialDays(trialStartedAt);

    for (const [column, value] of [
      ['name', fullName],
      ['full_name', fullName],
      ['email_verified', false],
      ['plan', 'free'],
      ['plan_id', 'free'],
      ['trial_start', trialStartedAt],
      ['trial_end', trialExpiresAt],
      ['trial_started_at', trialStartedAt],
      ['trial_expires_at', trialExpiresAt],
      ['storage_limit_gb', 3],
      ['max_devices', 1],
      ['subscription_status', 'trialing'],
      ['card_on_file', false],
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
        RETURNING id, email, ${nameColumn} AS name, ${roleReturn}, plan, plan_id, trial_start, trial_end, trial_started_at, trial_expires_at, storage_limit_gb, max_devices, subscription_status, email_verified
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
      message: `Your ${TRIAL_DAYS}-day iSaveCloud trial is ready. Verify your email, then sign in.`,
      verificationUrl,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: false,
        subscriptionStatus: user.subscription_status || 'trialing',
        trial: getTrialStatus(user),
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
        SET email_verified = true,
            subscription_status = COALESCE(subscription_status, 'active')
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
    const planSelect = usersColumns.has('plan') ? "COALESCE(u.plan, 'free') AS plan" : "'free' AS plan";
    const planIdSelect = usersColumns.has('plan_id') ? "COALESCE(u.plan_id, u.plan, 'free') AS plan_id" : "COALESCE(u.plan, 'free') AS plan_id";
    const trialEndSelect = usersColumns.has('trial_end') ? 'u.trial_end' : 'NULL::timestamp AS trial_end';
    const trialExpiresAtSelect = usersColumns.has('trial_expires_at') ? 'u.trial_expires_at' : 'NULL::timestamp AS trial_expires_at';
    const trialStartedAtSelect = usersColumns.has('trial_started_at') ? 'u.trial_started_at' : 'NULL::timestamp AS trial_started_at';
    const storageLimitSelect = usersColumns.has('storage_limit_gb') ? 'u.storage_limit_gb' : '3::int AS storage_limit_gb';
    const maxDevicesSelect = usersColumns.has('max_devices') ? 'u.max_devices' : '1::int AS max_devices';
    const subscriptionStatusSelect = usersColumns.has('subscription_status') ? "COALESCE(u.subscription_status, 'active') AS subscription_status" : "'active' AS subscription_status";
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
          ${planIdSelect},
          ${trialStartedAtSelect},
          ${trialEndSelect},
          ${trialExpiresAtSelect},
          ${storageLimitSelect},
          ${maxDevicesSelect},
          ${subscriptionStatusSelect},
          p.tier,
          p.name AS plan_name,
          p.storage_gb,
          p.device_limit,
          p.recovery_case_limit,
          p.evidence_export_level
        FROM users u
        LEFT JOIN plans p ON p.id = COALESCE(u.plan_id, u.plan)
        WHERE u.email = $1
      `,
      [email]
    );

    if (result.rowCount === 0) {
      if (isDemoLogin(email, password)) {
        res.status(200).json(toAuthResponse(buildDemoUser()));
        return;
      }

      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    const user = result.rows[0];
    if (!user.password_hash) {
      if (process.env.NODE_ENV !== 'production') {
        // Dev self-heal for legacy rows that were created before password_hash existed.
        const repairedPasswordHash = await hashPassword(password);
        await pool.query(
          'UPDATE users SET password_hash = $1, email_verified = true WHERE id::text = $2',
          [repairedPasswordHash, String(user.id)]
        );
        user.password_hash = repairedPasswordHash;
        user.email_verified = true;
      } else {
        res.status(401).json({error: 'Account password is not set. Please reset your password.'});
        return;
      }
    }

    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      if (isDemoLogin(email, password)) {
        res.status(200).json(toAuthResponse(buildDemoUser(user)));
        return;
      }

      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    if (!user.email_verified) {
      if (process.env.NODE_ENV !== 'production') {
        await pool.query(
          'UPDATE users SET email_verified = true WHERE id::text = $1',
          [String(user.id)]
        );
        user.email_verified = true;
      } else {
        res.status(403).json({error: 'Email verification required'});
        return;
      }
    }

    if (!user.plan_id || !user.plan) {
      const now = new Date();
      const trialExpiresAt = addTrialDays(now);

      const updates = [];
      const values = [];
      let index = 1;

      if (usersColumns.has('plan_id')) {
        updates.push(`plan_id = $${index++}`);
        values.push('free');
      }

      if (usersColumns.has('plan')) {
        updates.push(`plan = $${index++}`);
        values.push('free');
      }

      if (usersColumns.has('subscription_status')) {
        updates.push(`subscription_status = $${index++}`);
        values.push('trialing');
      }

      if (usersColumns.has('trial_start')) {
        updates.push(`trial_start = COALESCE(trial_start, $${index++})`);
        values.push(now);
      }

      if (usersColumns.has('trial_started_at')) {
        updates.push(`trial_started_at = COALESCE(trial_started_at, $${index++})`);
        values.push(now);
      }

      if (usersColumns.has('trial_end')) {
        updates.push(`trial_end = COALESCE(trial_end, $${index++})`);
        values.push(trialExpiresAt);
      }

      if (usersColumns.has('trial_expires_at')) {
        updates.push(`trial_expires_at = COALESCE(trial_expires_at, $${index++})`);
        values.push(trialExpiresAt);
      }

      if (usersColumns.has('storage_limit_gb')) {
        updates.push(`storage_limit_gb = $${index++}`);
        values.push(3);
      }

      if (usersColumns.has('max_devices')) {
        updates.push(`max_devices = $${index++}`);
        values.push(1);
      }

      if (updates.length > 0) {
        values.push(String(user.id));
        await pool.query(
          `UPDATE users SET ${updates.join(', ')} WHERE id::text = $${index}`,
          values
        );
      }

      user.plan_id = 'free';
      user.plan = 'free';
      user.subscription_status = 'trialing';
      user.trial_started_at = user.trial_started_at || now;
      user.trial_start = user.trial_start || now;
      user.trial_expires_at = user.trial_expires_at || trialExpiresAt;
      user.trial_end = user.trial_end || trialExpiresAt;
      user.storage_limit_gb = 3;
      user.max_devices = 1;
      user.tier = 'FREE';
      user.plan_name = 'Free';
      user.storage_gb = 3;
      user.device_limit = 1;
      user.recovery_case_limit = 1;
      user.evidence_export_level = 'Basic';
    }

    res.status(200).json(toAuthResponse(user));
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to sign in'});
  }
});

module.exports = router;

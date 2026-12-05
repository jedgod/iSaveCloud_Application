const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth, signAccessToken } = require('../middleware/auth');
const { TRIAL_DAYS, addTrialDays, getTrialStatus } = require('../lib/trial-access');
const { PLAN_LIMITS } = require('../billing/plan-limits');
const { recordTrialEvent, resolveTrialLength } = require('../subscriptions/trial-lifecycle');
const mfaStore = require('../lib/mfa-store');
const {markStepUp} = require('../lib/recent-auth');
const mfaVerify = require('../lib/mfa-verify');
const riskEngine = require('../lib/risk-engine');
const pushMfa = require('../lib/push-mfa');

const router = Router();
const DEMO_EMAIL = String(process.env.DEMO_EMAIL || '').trim().toLowerCase();
const DEMO_PASSWORD = String(process.env.DEMO_PASSWORD || '');
const DEMO_AUTH_ENABLED =
  process.env.NODE_ENV !== 'production' &&
  process.env.ENABLE_DEMO_AUTH === 'true' &&
  DEMO_EMAIL.length > 3 &&
  DEMO_PASSWORD.length >= 12;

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

function hashRefreshToken(token) {
  const pepper=process.env.REFRESH_TOKEN_PEPPER||process.env.JWT_SECRET;
  if(!pepper&&process.env.NODE_ENV==='production')throw new Error('REFRESH_TOKEN_PEPPER is required in production');
  return crypto.createHmac('sha256',pepper||'isavecloud-local-refresh-pepper').update(String(token)).digest('hex');
}

async function ensureSessionSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY,"userId" TEXT NOT NULL,refresh_token_hash TEXT NOT NULL,refresh_token_family_id TEXT NOT NULL,refresh_token_version INTEGER NOT NULL DEFAULT 1,expires_at TIMESTAMP(3) NOT NULL,revoked_at TIMESTAMP(3),reuse_detected_at TIMESTAMP(3),user_agent TEXT,ip_address TEXT,last_used_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions("userId",revoked_at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_auth_sessions_family ON auth_sessions(refresh_token_family_id)`);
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
      ('free', 'Free', 'FREE', 0, 0.5, 1, 1, 'Basic'),
      ('basic', 'Basic', 'BASIC', 1999, 10, 2, 2, 'Standard'),
      ('pro', 'Pro', 'PRO', 2999, 20, 3, 3, 'Advanced'),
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
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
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

  if (!columns.has('mobile_number')) {
    statements.push('ALTER TABLE users ADD COLUMN mobile_number TEXT');
  }

  if (!columns.has('phone_verified')) {
    statements.push('ALTER TABLE users ADD COLUMN phone_verified BOOLEAN DEFAULT false');
  }

  if (!columns.has('registration_profile')) {
    statements.push("ALTER TABLE users ADD COLUMN registration_profile JSONB NOT NULL DEFAULT '{}'::jsonb");
  }

  if (!columns.has('legal_consents')) {
    statements.push("ALTER TABLE users ADD COLUMN legal_consents JSONB NOT NULL DEFAULT '{}'::jsonb");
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
  return DEMO_AUTH_ENABLED && email === DEMO_EMAIL && password === DEMO_PASSWORD;
}

function buildDemoUser(overrides = {}) {
  const plan = ['free', 'basic', 'pro', 'enterprise'].includes(
    String(process.env.DEMO_PLAN || '').toLowerCase(),
  )
    ? String(process.env.DEMO_PLAN).toLowerCase()
    : 'free';
  const tier = plan === 'enterprise' ? 'ENTERPRISE' : plan === 'pro' ? 'PRO' : plan === 'basic' ? 'BASIC' : 'FREE';
  return {
    ...overrides,
    id: 'local-demo-user',
    user_id: overrides.user_id || overrides.userId || 'ISAVE-2026-DEMO',
    name: overrides.name || overrides.full_name || 'Jerry Wonder',
    full_name: overrides.full_name || overrides.name || 'Jerry Wonder',
    email: DEMO_EMAIL,
    role: overrides.role || 'user',
    plan,
    plan_id: plan,
    tier,
    plan_name: plan.charAt(0).toUpperCase() + plan.slice(1),
    trial_started_at: overrides.trial_started_at || overrides.trial_start || new Date().toISOString(),
    trial_expires_at:
      overrides.trial_expires_at ||
      overrides.trial_end ||
      new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    subscription_status: 'active',
    card_on_file: true,
    is_demo: true,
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
        storageGb: Number(user.storage_limit_gb ?? user.storage_gb ?? PLAN_LIMITS.free.storageGb),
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

async function issueAuthResponse(user, req) {
  await ensureSessionSchema();
  const sessionId = crypto.randomUUID();
  const refreshToken = createToken();
  const familyId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await pool.query(`INSERT INTO auth_sessions(id,"userId",refresh_token_hash,refresh_token_family_id,expires_at,user_agent,ip_address) VALUES($1,$2,$3,$4,$5,$6,$7)`,[sessionId,String(user.id),hashRefreshToken(refreshToken),familyId,expiresAt,String(req.headers['user-agent']||''),req.ip||null]);
  const base = toAuthResponse(user);
  const accessToken = signAccessToken({sub:user.id,email:user.email,planId:resolvePlan(user),tier:normalizeTier(user),sid:sessionId,demo:Boolean(user.is_demo)});
  return {...base,token:accessToken,accessToken,accessTokenExpiresAt:new Date(Date.now()+15*60*1000).toISOString(),refreshToken,refreshTokenExpiresAt:expiresAt.toISOString(),sessionId};
}

async function loadAuthUserById(userId) {
  await ensureAuthColumns();
  const usersColumns = await getUsersColumns();
  const nameColumn = await getUserNameColumn();
  const passwordColumn = await getPasswordColumn();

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
      WHERE u.id::text = $1
    `,
    [String(userId)]
  );

  return result.rows[0] || null;
}

const MINIMUM_ACCOUNT_AGE = 18;

function isAtLeastMinimumAge(dateOfBirth) {
  const dob = new Date(`${dateOfBirth}T00:00:00Z`);
  // Date() rolls 2000-02-31 over to March 2, so require the round trip to match.
  if (Number.isNaN(dob.getTime()) || dob.toISOString().slice(0, 10) !== dateOfBirth) return false;
  const cutoff = new Date();
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - MINIMUM_ACCOUNT_AGE);
  return dob <= cutoff;
}

router.post('/auth/register', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const firstName = String(req.body?.firstName || '').trim();
  const lastName = String(req.body?.lastName || '').trim();
  const fullName = String(req.body?.fullName || req.body?.name || [firstName, lastName].filter(Boolean).join(' ')).trim();
  const password = String(req.body?.password || '');
  const dateOfBirth = String(req.body?.dateOfBirth || '').trim();
  const gender = String(req.body?.gender || '').trim();
  const country = String(req.body?.country || '').trim();
  const stateProvince = String(req.body?.stateProvince || '').trim();
  const city = String(req.body?.city || '').trim();
  const preferredLanguage = String(req.body?.preferredLanguage || '').trim();
  const timeZone = String(req.body?.timeZone || '').trim();
  const countryCode = String(req.body?.countryCode || '').trim();
  const mobileNumber = String(req.body?.mobileNumber || '').trim();
  const isExpandedRegistration = req.body?.registrationVersion === '2026-08';

  if (isExpandedRegistration && (!firstName || !lastName)) {
    res.status(400).json({error: 'First name and last name are required'});
    return;
  }

  if (!fullName || fullName.length < 2) {
    res.status(400).json({error: 'Name must be at least 2 characters long'});
    return;
  }

  if (!isValidEmail(email)) {
    res.status(400).json({error: 'Enter a valid email address'});
    return;
  }

  if (isExpandedRegistration && (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(Date.parse(`${dateOfBirth}T00:00:00Z`)))) {
    res.status(400).json({error: 'Enter a valid date of birth using YYYY-MM-DD'});
    return;
  }

  if (isExpandedRegistration && gender !== 'Male' && gender !== 'Female') {
    res.status(400).json({error: 'Select Male or Female'});
    return;
  }

  const hasDateOfBirth = /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth);
  if (hasDateOfBirth ? !isAtLeastMinimumAge(dateOfBirth) : req.body?.ageConfirmed !== true) {
    res.status(400).json({error: `You must be ${MINIMUM_ACCOUNT_AGE} or older to create an account`});
    return;
  }

  if (isExpandedRegistration && ![country, stateProvince, city, preferredLanguage, timeZone].every(Boolean)) {
    res.status(400).json({error: 'Country, state or province, city, preferred language, and time zone are required'});
    return;
  }

  if (isExpandedRegistration && (!/^\+\d{1,4}$/.test(countryCode) || !/^\d{7,15}$/.test(mobileNumber))) {
    res.status(400).json({error: 'Enter a valid country code and mobile number'});
    return;
  }

  if (password.length < 12 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return res.status(400).json({error:'Use 12?128 characters with an uppercase letter, lowercase letter, number, and symbol.'});
  }

  if ([req.body?.acceptTerms, req.body?.acceptPrivacy, req.body?.acceptRecoveryLimitations, req.body?.consentEncryptedStorage].some(value => value !== true)) {
    res.status(400).json({error: 'All required privacy and legal consents must be accepted'});
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    try { require('../lib/password-recovery').deliveryConfig(); }
    catch { return res.status(503).json({error:'Account verification email is temporarily unavailable.'}); }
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
    const acceptedAt = new Date().toISOString();
    const registrationProfile = {
      firstName,
      middleName: String(req.body?.middleName || '').trim() || null,
      lastName,
      displayName: String(req.body?.displayName || '').trim() || null,
      dateOfBirth,
      gender: gender || null,
      country,
      stateProvince,
      city,
      preferredLanguage,
      timeZone,
      countryCode,
      secondaryEmail: normalizeEmail(req.body?.secondaryEmail) || null,
      secondaryPhone: String(req.body?.secondaryPhone || '').trim() || null,
      username: String(req.body?.username || '').trim() || null,
    };
    const legalConsents = {
      terms: acceptedAt,
      privacy: acceptedAt,
      ageConfirmed18Plus: acceptedAt,
      recoveryLimitations: acceptedAt,
      encryptedStorage: acceptedAt,
      productUpdates: req.body?.productUpdates === true ? acceptedAt : null,
    };

    const insertColumns = ['email', nameColumn, passwordColumn];
    const insertValues = [email, fullName, passwordHash];

    if (idNeedsExplicitValue) {
      insertColumns.unshift('id');
      insertValues.unshift(`usr_${crypto.randomUUID()}`);
    }

    const trialStartedAt = new Date();
    const trialLength = await resolveTrialLength(pool, req.body?.trialCampaign);
    const trialExpiresAt = addTrialDays(trialStartedAt, trialLength.days);

    const accountValues = [
      ['name', fullName],
      ['full_name', fullName],
      ['email_verified', false],
      ['plan', 'free'],
      ['plan_id', 'free'],
      ['trial_start', trialStartedAt],
      ['trial_end', trialExpiresAt],
      ['trial_started_at', trialStartedAt],
      ['trial_expires_at', trialExpiresAt],
      ['storage_limit_gb', PLAN_LIMITS.free.storageGb],
      ['max_devices', 1],
      ['subscription_status', 'trialing'],
      ['card_on_file', false],
    ];

    if (isExpandedRegistration) {
      accountValues.push(
        ['mobile_number', `${countryCode}${mobileNumber}`],
        ['phone_verified', false],
        ['registration_profile', JSON.stringify(registrationProfile)],
        ['legal_consents', JSON.stringify(legalConsents)]
      );
    }

    for (const [column, value] of accountValues) {
      if (usersColumns.has(column) || column === 'full_name') {
        if (!insertColumns.includes(column)) {
          insertColumns.push(column);
          insertValues.push(value);
        }
      }
    }

    // storage_limit_gb is cast: Free's 0.5 GB is not an integer, and the column is INTEGER until 20261211_lost_mode_subscription_policy.sql runs.
    const placeholders = insertValues.map((_, index) => `$${index + 1}${insertColumns[index] === 'storage_limit_gb' ? '::numeric' : ''}`).join(', ');
    const result = await pool.query(
      `
        INSERT INTO users (${insertColumns.join(', ')})
        VALUES (${placeholders})
        RETURNING id, email, ${nameColumn} AS name, ${roleReturn}, plan, plan_id, trial_start, trial_end, trial_started_at, trial_expires_at, storage_limit_gb, max_devices, subscription_status, email_verified
      `,
      insertValues
    );

    const user = result.rows[0];
    await recordTrialEvent(pool, {
      userId: user.id,
      type: 'TRIAL_STARTED',
      startedAt: trialStartedAt,
      expiresAt: trialExpiresAt,
      campaignCode: trialLength.campaignCode,
      details: {trialDays: trialLength.days},
    });
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await pool.query(
      `
        INSERT INTO email_verification_tokens (id, user_id, token, expires_at)
        VALUES ($1, $2, $3, $4)
      `,
      [`evt_${crypto.randomUUID()}`, String(user.id), require('../lib/password-recovery').digest(verificationToken), expiresAt]
    );

    const verificationUrl = `${process.env.PUBLIC_WEB_URL || process.env.WEB_URL || 'http://localhost:3810'}/verify-email?token=${verificationToken}`;

    if (process.env.NODE_ENV === 'production') await passwordRecovery.queueVerification(email, verificationToken);

    res.status(201).json({
      ok: true,
      message: `Your ${trialLength.days}-day iSaveCloud trial is ready. Verify your email, then sign in.`,
      ...(process.env.NODE_ENV !== 'production' ? {verificationUrl} : {}),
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
      [require('../lib/password-recovery').digest(token)]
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

router.post('/auth/resend-verification', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'A valid email is required' });
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    try { require('../lib/password-recovery').deliveryConfig(); }
    catch { return res.status(503).json({error:'Account verification email is temporarily unavailable.'}); }
  }
  try {
    await ensureAuthColumns();
    const result = await pool.query('SELECT id, email_verified FROM users WHERE email = $1', [email]);
    const user = result.rows[0];

    if (!user || user.email_verified) {
      res.json({ ok: true, message: 'If that account needs verification, a new link has been issued.' });
      return;
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await pool.query(
      `INSERT INTO email_verification_tokens (id, user_id, token, expires_at) VALUES ($1, $2, $3, $4)`,
      [`evt_${crypto.randomUUID()}`, String(user.id), require('../lib/password-recovery').digest(verificationToken), expiresAt]
    );

    const verificationUrl = `${process.env.PUBLIC_WEB_URL || process.env.WEB_URL || 'http://localhost:3810'}/verify-email?token=${verificationToken}`;

    if (process.env.NODE_ENV === 'production') await passwordRecovery.queueVerification(email, verificationToken);
    res.json({ok:true,message:'If that account needs verification, a new link has been issued.', ...(process.env.NODE_ENV !== 'production' ? {verificationUrl} : {})});
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to resend verification link' });
  }
});

const {createPasswordRecovery} = require('../lib/password-recovery');
const passwordRecovery = createPasswordRecovery({pool, hashPassword, getPasswordColumn, ensureAuthColumns, ensureSessionSchema});

router.post('/auth/forgot-password', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const started = Date.now();
  try {
    const email = normalizeEmail(req.body?.email).slice(0, 254);
    const result = await passwordRecovery.request(isValidEmail(email) ? email : '');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 400 - (Date.now() - started))));
    res.json(result);
  } catch {
    res.status(503).json({error: 'Password recovery is temporarily unavailable. Please try again later.'});
  }
});

router.post('/auth/reset-password', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  if (password.length < 12 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return res.status(400).json({error: 'Use 12?128 characters with an uppercase letter, lowercase letter, number, and symbol.'});
  }
  try {
    if (!await passwordRecovery.reset(token, password)) return res.status(400).json({error: 'This reset link is invalid, expired, or already used. Request a new link.'});
    res.json({ok: true, message: 'Password updated. Sign in with your new password. Existing sessions have been signed out.'});
  } catch {
    res.status(503).json({error: 'Unable to reset your password right now. Please try again.'});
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
          COALESCE((to_jsonb(u)->>'operations_suspended')::boolean,false) AS operations_suspended,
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
        res.status(200).json({requiresMfa: false, ...await issueAuthResponse(buildDemoUser(), req)});
        return;
      }

      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    const user = result.rows[0];
    if (!user.password_hash) {
      // Never set a password during login: whoever signs in first would own the account. Legacy rows without a
      // password must go through the password-reset flow.
      res.status(401).json({error: 'Account password is not set. Please reset your password.'});
      return;
    }

    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      await require('../security/login-context').recordFailure(pool, email);
      if (isDemoLogin(email, password)) {
        res.status(200).json({requiresMfa: false, ...await issueAuthResponse(buildDemoUser(user), req)});
        return;
      }

      res.status(401).json({error: 'Invalid credentials'});
      return;
    }

    if (user.operations_suspended) {
      return res.status(403).json({error: 'Account access is suspended. Contact support for an access review.'});
    }
    if (!user.email_verified) {
      // Email verification is never granted implicitly at login, in any environment.
      res.status(403).json({error: 'Email verification required'});
      return;
    }

    // Safe reconciliation: only a row with NO plan information at all gets the free-trial defaults, and only NULL columns are
    // filled. An existing plan, subscription state, limit, suspension or MFA setting is never changed, and nothing paid is granted.
    if (!user.plan_id && !user.plan) {
      const now = new Date();
      const trialExpiresAt = addTrialDays(now);

      const updates = [];
      const values = [];
      let index = 1;

      if (usersColumns.has('plan_id')) {
        updates.push(`plan_id = COALESCE(plan_id, $${index++})`);
        values.push('free');
      }

      if (usersColumns.has('plan')) {
        updates.push(`plan = COALESCE(plan, $${index++})`);
        values.push('free');
      }

      if (usersColumns.has('subscription_status')) {
        updates.push(`subscription_status = COALESCE(subscription_status, $${index++})`);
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
        updates.push(`storage_limit_gb = COALESCE(storage_limit_gb, $${index++}::numeric)`);
        values.push(PLAN_LIMITS.free.storageGb);
      }

      if (usersColumns.has('max_devices')) {
        updates.push(`max_devices = COALESCE(max_devices, $${index++})`);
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
      user.storage_limit_gb = PLAN_LIMITS.free.storageGb;
      user.max_devices = 1;
      user.tier = 'FREE';
      user.plan_name = 'Free';
      user.storage_gb = PLAN_LIMITS.free.storageGb;
      user.device_limit = 1;
      user.recovery_case_limit = 1;
      user.evidence_export_level = 'Basic';
    }

    const deviceFingerprintHash = req.body?.deviceFingerprintHash
      ? crypto.createHash('sha256').update(String(req.body.deviceFingerprintHash)).digest('hex')
      : null;

    const risk = await riskEngine.assessLoginRisk(pool, {
      userId: user.id,
      ...await require('../security/login-context').loginContext(pool, req, email),
      deviceFingerprintHash,
    });

    if (risk.decision === 'BLOCK') {
      await mfaStore.writeAuditEvent(pool, user.id, 'RISK_LOGIN_BLOCKED', 'CRITICAL', {reasons: risk.reasons});
      res.status(403).json({code: 'RISK_BLOCKED', message: 'This sign-in was blocked for security reasons.'});
      return;
    }

    const mfaSettings = await mfaStore.getMfaSettings(user.id);
    const pushDevices = await pushMfa.getActivePushDevices(user.id);
    const hasPush = pushDevices.length > 0;
    const requiresStepUp = Boolean(mfaSettings?.enabled) || (risk.decision === 'STEP_UP' && hasPush);

    if (requiresStepUp) {
      const challengeToken = crypto.randomBytes(32).toString('base64url');
      const ttlSeconds = Number(process.env.MFA_CHALLENGE_TTL_SECONDS || 300);

      await mfaStore.issueChallenge(pool, {
        userId: user.id,
        challengeHash: mfaStore.hashValue(challengeToken),
        ttlSeconds,
      });

      const allowedMethods = [];
      if (mfaSettings?.enabled) allowedMethods.push('TOTP', 'RECOVERY_CODE');

      let pushChallengeId;
      if (hasPush) {
        const pushChallenge = await pushMfa.createPushChallenge({
          userId: user.id,
          requestingDeviceName: req.body?.client?.deviceName || req.get('user-agent') || null,
          requestingIp: req.ip,
          requestingCountry: req.get('x-country-code') || null,
          ttlSeconds,
          challengeToken, // same secret the requesting device already holds; required to poll the approval status
        });
        await pushMfa.dispatchPushApprovalNotifications(user.id, pushChallenge.id);
        pushChallengeId = pushChallenge.id;
        allowedMethods.push('PUSH_APPROVAL');
      }

      await mfaStore.writeAuditEvent(pool, user.id, 'MFA_CHALLENGE_CREATED', 'INFO', {
        ipAddress: req.ip,
        userAgent: req.get('user-agent') || null,
        riskDecision: risk.decision,
        riskReasons: risk.reasons,
      });

      res.status(200).json({
        requiresMfa: true,
        challengeToken,
        challengeExpiresInSeconds: ttlSeconds,
        allowedMethods,
        pushChallengeId,
      });
      return;
    }

    if (risk.decision !== 'ALLOW') {
      // Fail closed. A risky sign-in needs a second factor; if none is available, or the risk engine returned anything other
      // than an explicit ALLOW, no session is issued. (Previously this only wrote an audit event and signed the user in.)
      await mfaStore.writeAuditEvent(pool, user.id, 'RISK_STEP_UP_UNAVAILABLE', 'WARNING', {reasons: risk.reasons, decision: String(risk.decision)});
      res.status(403).json({
        code: 'STEP_UP_UNAVAILABLE',
        error: 'Additional verification is required for this sign-in, but no verification method is set up. Use account recovery or contact support.',
      });
      return;
    }

    const session = await issueAuthResponse(user, req);
    await markStepUp(pool, {sessionId: session.sessionId, method: 'PASSWORD'});
    res.status(200).json({requiresMfa: false, ...session});
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to sign in'});
  }
});

router.post('/auth/refresh', async (req, res) => {
  const sessionId=String(req.body?.sessionId||''),refreshToken=String(req.body?.refreshToken||'');
  if(!sessionId||refreshToken.length<20)return res.status(400).json({error:'Session and refresh token are required'});
  try {
    await ensureSessionSchema();
    const rotated = await require('../services/refresh-session').rotateRefreshSession(pool, {sessionId, refreshToken, hashToken: hashRefreshToken, createToken});
    if (rotated.status !== 200) return res.status(rotated.status).json({error: rotated.error});
    const user = rotated.user;
    const accessToken = signAccessToken({sub: String(user.id), email: user.email, planId: resolvePlan(user), tier: normalizeTier(user), sid: sessionId});
    res.json({...toAuthResponse(user), token: accessToken, accessToken, accessTokenExpiresAt: new Date(Date.now()+15*60*1000).toISOString(), refreshToken: rotated.nextToken, refreshTokenExpiresAt: new Date(rotated.expiresAt).toISOString(), sessionId});
  } catch (error) {
    // Message only (never the token). This used to swallow the error, so a failing query looked like an anonymous 503.
    console.error(`[auth] refresh failed: ${String(error?.message || error).slice(0, 200)}`);
    res.status(503).json({error: 'Unable to refresh session'});
  }
});

// Refreshes the current session's step-up recency (last_step_up_at) without
// issuing new tokens, so an already-authenticated user can pass
// requireRecentAuthentication (e.g. before disabling MFA or regenerating
// recovery codes) without signing out and back in.
router.post('/auth/reauthenticate', requireAuth, async (req, res) => {
  const password = String(req.body?.password || '');

  if (!password) {
    res.status(400).json({error: 'Confirm your password to continue'});
    return;
  }

  if (!req.auth?.sessionId) {
    res.status(401).json({error: 'An active session is required'});
    return;
  }

  try {
    const passwordColumn = await getPasswordColumn();
    if (!passwordColumn) {
      res.status(500).json({error: 'Users table is missing a password column'});
      return;
    }

    const result = await pool.query(`SELECT ${passwordColumn} AS password_hash FROM users WHERE id::text = $1`, [req.auth.userId]);
    const storedHash = result.rows[0]?.password_hash;
    const valid = storedHash ? await verifyPassword(password, storedHash) : false;

    if (!valid) {
      res.status(401).json({error: 'Incorrect password'});
      return;
    }

    await ensureSessionSchema();
    const mfaRequired = await mfaVerify.mfaEnabledFor(req.auth.userId);
    if (mfaRequired) {
      // Password alone must never satisfy step-up on an MFA account.
      const mfaCode = String(req.body?.mfaCode || '');
      if (!mfaCode) {
        res.status(403).json({code: 'MFA_REQUIRED', error: 'Enter your authenticator code to continue.'});
        return;
      }
      const totpResult = await mfaVerify.verifyUserTotpDetailed(req.auth.userId, mfaCode);
      if (!totpResult.ok) {
        if (totpResult.reason === 'locked') {
          res.set('Retry-After', String(totpResult.retryAfterSeconds));
          res.status(429).json({code: 'STEP_UP_LOCKED', error: 'Too many incorrect codes. Try again later.', retryAfterSeconds: totpResult.retryAfterSeconds});
          return;
        }
        await mfaStore.writeAuditEvent(pool, req.auth.userId, 'SESSION_STEP_UP_FAILED', 'WARNING', {reason: totpResult.reason === 'replay' ? 'mfa_code_reused' : 'mfa_code'});
        res.status(401).json({error: totpResult.reason === 'replay' ? 'That code was already used. Wait for the next code.' : 'Incorrect authenticator code'});
        return;
      }
      await markStepUp(pool, {sessionId: req.auth.sessionId, method: 'MFA'});
      await mfaStore.writeAuditEvent(pool, req.auth.userId, 'SESSION_STEP_UP_CONFIRMED', 'INFO', {method: 'PASSWORD_AND_TOTP'});
      res.json({ok: true, method: 'MFA'});
      return;
    }
    await markStepUp(pool, {sessionId: req.auth.sessionId, method: 'PASSWORD'});
    await mfaStore.writeAuditEvent(pool, req.auth.userId, 'SESSION_STEP_UP_CONFIRMED');

    res.json({ok: true});
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to reauthenticate'});
  }
});

router.post('/auth/logout', requireAuth, async (req,res)=>{try{await ensureSessionSchema();if(req.auth?.sessionId)await pool.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1 AND "userId"=$2`,[req.auth.sessionId,req.auth.userId]);res.json({ok:true});}catch{res.status(500).json({error:'Unable to revoke session'});}});
router.get('/auth/sessions',requireAuth,async(req,res)=>{try{await ensureSessionSchema();const result=await pool.query(`SELECT id,expires_at AS "expiresAt",created_at AS "createdAt",last_used_at AS "lastUsedAt",user_agent AS "userAgent",ip_address AS "ipAddress" FROM auth_sessions WHERE "userId"=$1 AND revoked_at IS NULL ORDER BY last_used_at DESC`,[req.auth.userId]);res.json(result.rows);}catch{res.status(500).json({error:'Unable to list sessions'});}});
router.delete('/auth/sessions/:sessionId',requireAuth,async(req,res)=>{try{await ensureSessionSchema();await pool.query(`UPDATE auth_sessions SET revoked_at=NOW() WHERE id=$1 AND "userId"=$2`,[String(req.params.sessionId),req.auth.userId]);res.json({ok:true});}catch{res.status(500).json({error:'Unable to revoke session'});}});

module.exports = router;
module.exports.issueAuthResponse = issueAuthResponse;
module.exports.loadAuthUserById = loadAuthUserById;
module.exports.verifyPassword = verifyPassword;
module.exports.hashPassword = hashPassword;
module.exports.getPasswordColumn = getPasswordColumn;
module.exports.ensureAuthColumns = ensureAuthColumns;
module.exports.ensureSessionSchema = ensureSessionSchema;

module.exports.passwordRecovery = passwordRecovery;

const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = Router();

let cachedUsersColumns = null;

async function getUsersColumns() {
  if (cachedUsersColumns) return cachedUsersColumns;
  const result = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users'`
  );
  cachedUsersColumns = new Set(result.rows.map(row => row.column_name));
  return cachedUsersColumns;
}

async function ensureOnboardingSchema() {
  const columns = await getUsersColumns();
  const statements = [];

  if (!columns.has('recovery_pin_hash')) statements.push('ALTER TABLE users ADD COLUMN recovery_pin_hash TEXT');
  if (!columns.has('biometric_preference_enabled')) statements.push('ALTER TABLE users ADD COLUMN biometric_preference_enabled BOOLEAN');
  if (!columns.has('onboarding_complete')) statements.push('ALTER TABLE users ADD COLUMN onboarding_complete BOOLEAN NOT NULL DEFAULT false');
  if (!columns.has('location_permission_granted')) statements.push('ALTER TABLE users ADD COLUMN location_permission_granted BOOLEAN');
  if (!columns.has('notification_permission_granted')) statements.push('ALTER TABLE users ADD COLUMN notification_permission_granted BOOLEAN');

  if (statements.length > 0) {
    for (const statement of statements) {
      await pool.query(statement);
    }
    cachedUsersColumns = null;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_recovery_secrets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      secret_hash TEXT NOT NULL,
      displayed_at TIMESTAMP NOT NULL DEFAULT now(),
      acknowledged_at TIMESTAMP,
      revoked_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT now()
    )
  `);
}

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

async function hashSecret(value) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise((resolve, reject) => {
    crypto.scrypt(value, salt, 64, (error, key) => (error ? reject(error) : resolve(key)));
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

function generateRecoverySecret() {
  const raw = crypto.randomBytes(15).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  return raw.match(/.{1,5}/g).join('-');
}

router.get('/onboarding/status', requireAuth, async (req, res) => {
  try {
    await ensureOnboardingSchema();
    const userId = getUserId(req);

    const userResult = await pool.query(
      `SELECT onboarding_complete, recovery_pin_hash, biometric_preference_enabled FROM users WHERE id::text = $1`,
      [userId]
    );
    const user = userResult.rows[0] || {};

    const secretResult = await pool.query(
      `SELECT id FROM user_recovery_secrets WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      [userId]
    );

    res.json({
      onboardingComplete: Boolean(user.onboarding_complete),
      recoveryPinCreated: Boolean(user.recovery_pin_hash),
      biometricPreferenceSet: user.biometric_preference_enabled !== null && user.biometric_preference_enabled !== undefined,
      biometricPreferenceEnabled: user.biometric_preference_enabled === true,
      recoverySecretIssued: secretResult.rowCount > 0,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load onboarding status' });
  }
});

router.post('/onboarding/recovery-pin', requireAuth, async (req, res) => {
  const pin = String(req.body?.pin || '');
  if (!/^\d{6}$/.test(pin)) {
    res.status(400).json({ error: 'A 6-digit recovery PIN is required' });
    return;
  }

  try {
    await ensureOnboardingSchema();
    const pinHash = await hashSecret(pin);
    await pool.query(`UPDATE users SET recovery_pin_hash = $1 WHERE id::text = $2`, [pinHash, getUserId(req)]);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to save recovery PIN' });
  }
});

router.post('/onboarding/biometric-preference', requireAuth, async (req, res) => {
  try {
    await ensureOnboardingSchema();
    await pool.query(`UPDATE users SET biometric_preference_enabled = $1 WHERE id::text = $2`, [
      Boolean(req.body?.enabled),
      getUserId(req),
    ]);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to save biometric preference' });
  }
});

router.post('/onboarding/recovery-secret', requireAuth, async (req, res) => {
  try {
    await ensureOnboardingSchema();
    const userId = getUserId(req);
    const recoverySecret = generateRecoverySecret();
    const secretHash = await hashSecret(recoverySecret);

    await pool.query(`UPDATE user_recovery_secrets SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    await pool.query(
      `INSERT INTO user_recovery_secrets (id, user_id, secret_hash) VALUES ($1, $2, $3)`,
      [`urs_${crypto.randomUUID()}`, userId, secretHash]
    );

    res.json({ recoverySecret });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate recovery secret' });
  }
});

router.post('/onboarding/recovery-secret/viewed', requireAuth, async (req, res) => {
  try {
    await ensureOnboardingSchema();
    await pool.query(
      `UPDATE user_recovery_secrets SET acknowledged_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL AND acknowledged_at IS NULL`,
      [getUserId(req)]
    );
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to update recovery secret status' });
  }
});

router.post('/onboarding/register-first-device', requireAuth, async (req, res) => {
  const displayName = String(req.body?.displayName || '').trim();
  const device = req.body?.device || {};

  if (!displayName) {
    res.status(400).json({ error: 'Device display name is required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = getUserId(req);
    const trustStatus = req.body?.trustedDevice ? 'trusted' : 'pending';
    const platform = String(device.platform || '').toUpperCase();
    const type = platform === 'IOS' || platform === 'ANDROID' ? 'PHONE' : 'OTHER';

    const created = await client.query(
      `
        INSERT INTO devices (
          id, "userId", name, type, brand, os_family, os_version,
          registration_source, trust_status, "updatedAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
        RETURNING *
      `,
      [
        crypto.randomUUID(),
        userId,
        displayName,
        type,
        device.brand || device.manufacturer || null,
        device.osName || device.platform || null,
        device.osVersion || null,
        'mobile_onboarding',
        trustStatus,
      ]
    );

    const row = created.rows[0];

    await client.query(
      `
        INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata)
        VALUES ($1, $2, $3, 'DEVICE_REGISTERED', 'INFO', $4::jsonb)
      `,
      [crypto.randomUUID(), userId, row.id, JSON.stringify({ source: 'onboarding', trustedDevice: Boolean(req.body?.trustedDevice) })]
    );

    await client.query('COMMIT');

    res.status(201).json({
      id: row.id,
      uniqueDeviceId: `ISC-${String(row.id).replace(/-/g, '').slice(-8).toUpperCase()}`,
      displayName: row.name,
      trusted: row.trust_status === 'trusted',
      status: row.status || 'ACTIVE',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to register device' });
  } finally {
    client.release();
  }
});

router.post('/onboarding/complete', requireAuth, async (req, res) => {
  try {
    await ensureOnboardingSchema();
    await pool.query(
      `UPDATE users SET onboarding_complete = true, location_permission_granted = $1, notification_permission_granted = $2 WHERE id::text = $3`,
      [Boolean(req.body?.locationPermissionGranted), Boolean(req.body?.notificationPermissionGranted), getUserId(req)]
    );
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to complete onboarding' });
  }
});

module.exports = router;

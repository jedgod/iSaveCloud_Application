const { Router } = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const mfaStore = require('../lib/mfa-store');
const { encryptSecret, decryptSecret, shouldRotateKey } = require('../lib/mfa-crypto');
const totp = require('../lib/totp');
const mfaVerify = require('../lib/mfa-verify');
const totpGuard = require('../lib/totp-guard');
const { markStepUp, requireRecentAuthentication } = require('../lib/recent-auth');
const authModule = require('./auth');

const router = Router();

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

function formatManualKey(secret) {
  return String(secret).match(/.{1,4}/g).join(' ');
}

async function requireRecentPassword(req, res) {
  const password = String(req.body?.password || '');
  if (!password) {
    res.status(400).json({ error: 'Confirm your password to continue' });
    return false;
  }

  const passwordColumn = await authModule.getPasswordColumn();
  if (!passwordColumn) {
    res.status(500).json({ error: 'Users table is missing a password column' });
    return false;
  }

  const result = await pool.query(`SELECT ${passwordColumn} AS password_hash FROM users WHERE id::text = $1`, [getUserId(req)]);
  const storedHash = result.rows[0]?.password_hash;

  const valid = storedHash ? await authModule.verifyPassword(password, storedHash) : false;
  if (!valid) {
    res.status(401).json({ error: 'Incorrect password' });
    return false;
  }

  return true;
}

router.post('/auth/mfa/enroll/start', requireAuth, async (req, res) => {
  try {
    if (!(await requireRecentPassword(req, res))) return;

    const userId = getUserId(req);
    const secret = totp.generateSecret();
    const encrypted = encryptSecret(secret);

    await pool.query(
      `
        INSERT INTO user_mfa_settings (user_id, enabled, method, totp_secret_ciphertext, totp_secret_iv, totp_secret_tag, encryption_key_version, updated_at)
        VALUES ($1, FALSE, 'TOTP', $2, $3, $4, $5, NOW())
        ON CONFLICT (user_id) DO UPDATE SET
          enabled = FALSE,
          totp_secret_ciphertext = EXCLUDED.totp_secret_ciphertext,
          totp_secret_iv = EXCLUDED.totp_secret_iv,
          totp_secret_tag = EXCLUDED.totp_secret_tag,
          encryption_key_version = EXCLUDED.encryption_key_version,
          updated_at = NOW()
      `,
      [userId, encrypted.ciphertext, encrypted.iv, encrypted.tag, encrypted.keyVersion]
    );

    const otpauthUrl = totp.buildOtpauthUrl({ secret, label: req.user?.email || req.auth?.email || userId });
    const qrDataUrl = await totp.generateQrDataUrl(otpauthUrl);

    await mfaStore.writeAuditEvent(pool, userId, 'MFA_ENROLLMENT_STARTED');

    res.json({ otpauthUrl, qrDataUrl, manualKey: formatManualKey(secret) });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to start MFA enrollment' });
  }
});

router.post('/auth/mfa/enroll/confirm', requireAuth, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '');

  try {
    const userId = getUserId(req);
    const settings = await mfaStore.getMfaSettings(userId);

    if (!settings?.totp_secret_ciphertext) {
      res.status(400).json({ error: 'Start enrollment before confirming a code' });
      return;
    }

    const secret = decryptSecret({
      ciphertext: settings.totp_secret_ciphertext,
      iv: settings.totp_secret_iv,
      tag: settings.totp_secret_tag,
      keyVersion: settings.encryption_key_version || 1,
    });

    const valid = await totp.verifyToken(code, secret);
    if (!valid) {
      await mfaStore.writeAuditEvent(pool, userId, 'MFA_VERIFICATION_FAILED', 'WARNING', { stage: 'enroll_confirm' });
      res.status(400).json({ error: 'Invalid verification code' });
      return;
    }

    await pool.query(
      `UPDATE user_mfa_settings SET enabled = TRUE, enrolled_at = NOW(), last_verified_at = NOW(), updated_at = NOW() WHERE user_id = $1`,
      [userId]
    );

    const recoveryCodes = await mfaStore.replaceRecoveryCodes(pool, userId, 10);

    await mfaStore.writeAuditEvent(pool, userId, 'MFA_ENABLED');

    res.json({ ok: true, recoveryCodes });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to confirm MFA enrollment' });
  }
});

router.post('/auth/mfa/verify', async (req, res) => {
  const challengeToken = String(req.body?.challengeToken || '').trim();
  const code = String(req.body?.code || '').trim();

  if (!challengeToken || !code) {
    res.status(400).json({ error: 'A challenge token and code are required' });
    return;
  }

  const client = await pool.connect();
  let outcome = null;

  try {
    await client.query('BEGIN');

    const challenge = await mfaStore.lockChallengeForVerification(client, mfaStore.hashValue(challengeToken));

    try {
      mfaStore.assertChallengeUsable(challenge);
    } catch (usabilityError) {
      await client.query('COMMIT');
      res.status(usabilityError.status || 401).json({ error: usabilityError.message });
      return;
    }

    await mfaStore.incrementChallengeAttempts(client, challenge.id);

    const isRecoveryCodeFormat = /^[A-Z0-9]{4,6}(-[A-Z0-9]{4,6}){1,4}$/i.test(code) || /^[A-Z0-9]{10,}$/i.test(code.replace(/-/g, ''));
    let verified = false;
    let usedRecoveryCode = false;

    if (/^\d{6}$/.test(code)) {
      const secret = decryptSecret({
        ciphertext: challenge.totp_secret_ciphertext,
        iv: challenge.totp_secret_iv,
        tag: challenge.totp_secret_tag,
        keyVersion: challenge.encryption_key_version || 1,
      });
      verified = await totp.verifyToken(code, secret);
      if (verified && !(await totpGuard.consumeCode(challenge.user_id, code))) verified = false; // a code is single use
    } else if (isRecoveryCodeFormat) {
      usedRecoveryCode = await mfaStore.useRecoveryCodeAtomically(client, challenge.user_id, code);
      verified = usedRecoveryCode;
    }

    if (!verified) {
      await client.query('COMMIT');
      await mfaStore.writeAuditEvent(pool, challenge.user_id, 'MFA_VERIFICATION_FAILED', 'WARNING');
      res.status(401).json({ error: 'The verification code is invalid.' });
      return;
    }

    await mfaStore.consumeChallenge(client, challenge.id);

    if (!usedRecoveryCode && shouldRotateKey(challenge.encryption_key_version || 1)) {
      const secret = decryptSecret({
        ciphertext: challenge.totp_secret_ciphertext,
        iv: challenge.totp_secret_iv,
        tag: challenge.totp_secret_tag,
        keyVersion: challenge.encryption_key_version || 1,
      });
      const reEncrypted = encryptSecret(secret);

      await client.query(
        `
          UPDATE user_mfa_settings
          SET totp_secret_ciphertext = $2, totp_secret_iv = $3, totp_secret_tag = $4, encryption_key_version = $5, updated_at = NOW()
          WHERE user_id = $1
        `,
        [challenge.user_id, reEncrypted.ciphertext, reEncrypted.iv, reEncrypted.tag, reEncrypted.keyVersion]
      );
    }

    await client.query(`UPDATE user_mfa_settings SET last_verified_at = NOW(), updated_at = NOW() WHERE user_id = $1`, [challenge.user_id]);

    await client.query('COMMIT');
    outcome = { userId: challenge.user_id, email: challenge.email, usedRecoveryCode };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(500).json({ error: error.message || 'Unable to verify MFA challenge' });
    return;
  } finally {
    client.release();
  }

  if (!outcome) return;

  try {
    const user = await authModule.loadAuthUserById(outcome.userId);
    if (!user) {
      res.status(401).json({ error: 'Account is no longer available' });
      return;
    }

    const session = await authModule.issueAuthResponse(user, req);
    await markStepUp(pool, { sessionId: session.sessionId, method: 'MFA' });

    await mfaStore.writeAuditEvent(pool, outcome.userId, outcome.usedRecoveryCode ? 'MFA_RECOVERY_CODE_USED' : 'MFA_VERIFICATION_SUCCEEDED', outcome.usedRecoveryCode ? 'WARNING' : 'INFO', {
      method: outcome.usedRecoveryCode ? 'RECOVERY_CODE' : 'TOTP',
      ipAddress: req.ip,
      userAgent: req.get('user-agent') || null,
    });

    res.json({ requiresMfa: false, ...session });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to issue session' });
  }
});

router.get('/auth/mfa/status', requireAuth, async (req, res) => {
  try {
    const userId = getUserId(req);
    const result = await pool.query(
      `
        SELECT
          m.enabled,
          m.method,
          m.enrolled_at,
          m.last_verified_at,
          COUNT(c.id) FILTER (WHERE c.used_at IS NULL)::int AS remaining_recovery_codes
        FROM user_mfa_settings m
        LEFT JOIN user_mfa_recovery_codes c ON c.user_id = m.user_id
        WHERE m.user_id = $1
        GROUP BY m.enabled, m.method, m.enrolled_at, m.last_verified_at
      `,
      [userId]
    );

    const row = result.rows[0];

    res.json({
      enabled: Boolean(row?.enabled),
      method: row?.method || 'TOTP',
      enrolledAt: row?.enrolled_at || null,
      lastVerifiedAt: row?.last_verified_at || null,
      remainingRecoveryCodes: row?.remaining_recovery_codes || 0,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load MFA status' });
  }
});

router.post('/auth/mfa/recovery-codes/regenerate', requireAuth, requireRecentAuthentication, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '');

  try {
    const userId = getUserId(req);
    const settings = await mfaStore.getMfaSettings(userId);

    if (!settings?.enabled) {
      res.status(400).json({ error: 'MFA is not enabled on this account' });
      return;
    }

    const regen = await mfaVerify.verifyUserTotpDetailed(userId, code);
    if (!regen.ok) {
      if (regen.reason === 'locked') {
        res.set('Retry-After', String(regen.retryAfterSeconds));
        res.status(429).json({ code: 'STEP_UP_LOCKED', error: 'Too many incorrect codes. Try again later.' });
        return;
      }
      res.status(401).json({ error: 'Confirm your current authenticator code to regenerate recovery codes' });
      return;
    }

    const recoveryCodes = await mfaStore.replaceRecoveryCodes(pool, userId, 10);
    await mfaStore.writeAuditEvent(pool, userId, 'MFA_RECOVERY_CODES_REGENERATED');

    res.json({ recoveryCodes });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to regenerate recovery codes' });
  }
});

router.post('/auth/mfa/disable', requireAuth, requireRecentAuthentication, async (req, res) => {
  try {
    const userId = getUserId(req);
    // Disabling MFA is the downgrade attack: require the current authenticator code on top of the MFA-level step-up.
    const disableCheck = await mfaVerify.verifyUserTotpDetailed(userId, req.body?.code);
    if (!disableCheck.ok) {
      if (disableCheck.reason === 'locked') {
        res.set('Retry-After', String(disableCheck.retryAfterSeconds));
        res.status(429).json({ code: 'STEP_UP_LOCKED', error: 'Too many incorrect codes. Try again later.' });
        return;
      }
      await mfaStore.writeAuditEvent(pool, userId, 'MFA_DISABLE_REFUSED', 'WARNING', {reason: disableCheck.reason === 'replay' ? 'code_reused' : 'code_missing_or_invalid'});
      res.status(401).json({ error: 'Confirm your current authenticator code to disable MFA' });
      return;
    }
    await pool.query(
      `UPDATE user_mfa_settings SET enabled = FALSE, totp_secret_ciphertext = NULL, totp_secret_iv = NULL, totp_secret_tag = NULL, updated_at = NOW() WHERE user_id = $1`,
      [userId]
    );
    await pool.query(`DELETE FROM user_mfa_recovery_codes WHERE user_id = $1`, [userId]);
    await mfaStore.writeAuditEvent(pool, userId, 'MFA_DISABLED');

    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to disable MFA' });
  }
});

module.exports = router;

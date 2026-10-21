const { Router } = require('express');
const crypto = require('crypto');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');

const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireRecentAuthentication, markStepUp } = require('../lib/recent-auth');
const { saveChallenge, consumeChallenge } = require('../lib/webauthn-store');
const mfaStore = require('../lib/mfa-store');
const authModule = require('./auth');

const router = Router();

const RP_NAME = process.env.WEBAUTHN_RP_NAME || 'iSaveCloud';
const RP_ID = process.env.WEBAUTHN_RP_ID || 'localhost';
const ORIGIN = process.env.WEBAUTHN_ORIGIN || 'http://localhost:3800';
const TTL = Number(process.env.WEBAUTHN_CHALLENGE_TTL_SECONDS || 300);

function getUserId(req) {
  return String(req.auth?.userId || req.user?.id || '');
}

router.post('/auth/passkeys/register/options', requireAuth, requireRecentAuthentication, async (req, res) => {
  try {
    const userId = getUserId(req);

    const existing = await pool.query(`SELECT credential_id, transports FROM user_passkeys WHERE user_id = $1`, [userId]);

    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: RP_ID,
      userID: new TextEncoder().encode(userId),
      userName: req.user?.email || req.auth?.email || userId,
      userDisplayName: req.user?.full_name || req.user?.email || userId,
      timeout: TTL * 1000,
      attestationType: 'none',
      excludeCredentials: existing.rows.map(row => ({
        id: row.credential_id,
        transports: row.transports || [],
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
    });

    await saveChallenge({ userId, challenge: options.challenge, purpose: 'REGISTRATION', ttlSeconds: TTL });

    res.json(options);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to start passkey registration' });
  }
});

router.post('/auth/passkeys/register/verify', requireAuth, requireRecentAuthentication, async (req, res) => {
  try {
    const userId = getUserId(req);
    const { challenge, friendlyName, ...response } = req.body || {};

    const consumed = await consumeChallenge({ challenge, purpose: 'REGISTRATION' });
    if (!consumed || consumed.user_id !== userId) {
      res.status(400).json({ error: 'Passkey registration challenge is invalid or expired.' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Passkey registration failed.' });
      return;
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

    await pool.query(
      `
        INSERT INTO user_passkeys (
          id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, friendly_name
        )
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)
      `,
      [
        crypto.randomUUID(),
        userId,
        credential.id,
        Buffer.from(credential.publicKey),
        credential.counter,
        JSON.stringify(credential.transports || []),
        credentialDeviceType,
        credentialBackedUp,
        friendlyName || 'My Passkey',
      ]
    );

    await mfaStore.writeAuditEvent(pool, userId, 'PASSKEY_REGISTERED', 'INFO', { friendlyName: friendlyName || 'My Passkey' });

    res.json({ verified: true });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Passkey registration failed.' });
  }
});

router.post('/auth/passkeys/authenticate/options', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();

    const userResult = await pool.query(`SELECT id, email FROM users WHERE LOWER(email) = $1 LIMIT 1`, [email]);
    const user = userResult.rows[0];

    if (!user) {
      // Do not reveal account existence: still return usable options.
      const options = await generateAuthenticationOptions({ rpID: RP_ID, userVerification: 'required' });
      res.json({ options });
      return;
    }

    const credentials = await pool.query(`SELECT credential_id, transports FROM user_passkeys WHERE user_id = $1`, [user.id]);

    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      timeout: TTL * 1000,
      userVerification: 'required',
      allowCredentials: credentials.rows.map(row => ({
        id: row.credential_id,
        transports: row.transports || [],
      })),
    });

    await saveChallenge({ userId: user.id, challenge: options.challenge, purpose: 'AUTHENTICATION', ttlSeconds: TTL });

    res.json({ userId: user.id, options });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to start passkey authentication' });
  }
});

router.post('/auth/passkeys/authenticate/verify', async (req, res) => {
  try {
    const { userId, authenticationResponse, challenge } = req.body || {};

    const challengeRecord = await consumeChallenge({ challenge, purpose: 'AUTHENTICATION' });
    if (!challengeRecord || challengeRecord.user_id !== userId) {
      res.status(401).json({ error: 'Passkey authentication challenge is invalid.' });
      return;
    }

    const passkeyResult = await pool.query(`SELECT * FROM user_passkeys WHERE user_id = $1 AND credential_id = $2 LIMIT 1`, [
      userId,
      authenticationResponse?.id,
    ]);
    const passkey = passkeyResult.rows[0];

    if (!passkey) {
      res.status(401).json({ error: 'Passkey is not registered.' });
      return;
    }

    const verification = await verifyAuthenticationResponse({
      response: authenticationResponse,
      expectedChallenge: challenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      credential: {
        id: passkey.credential_id,
        publicKey: passkey.public_key,
        counter: Number(passkey.counter),
        transports: passkey.transports || [],
      },
      requireUserVerification: true,
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Passkey authentication failed.' });
      return;
    }

    // A rolled-back (non-increasing) signature counter can indicate a cloned
    // authenticator; refuse to authenticate rather than silently accept it.
    if (verification.authenticationInfo.newCounter !== 0 && verification.authenticationInfo.newCounter <= Number(passkey.counter) && Number(passkey.counter) !== 0) {
      await mfaStore.writeAuditEvent(pool, userId, 'PASSKEY_COUNTER_ROLLBACK_REJECTED', 'CRITICAL', { passkeyId: passkey.id });
      res.status(401).json({ error: 'Passkey authentication failed.' });
      return;
    }

    await pool.query(`UPDATE user_passkeys SET counter = $2, last_used_at = NOW() WHERE id = $1`, [
      passkey.id,
      verification.authenticationInfo.newCounter,
    ]);

    const user = await authModule.loadAuthUserById(userId);
    if (!user) {
      res.status(401).json({ error: 'Account is no longer available.' });
      return;
    }

    const session = await authModule.issueAuthResponse(user, req);
    await markStepUp(pool, { sessionId: session.sessionId, method: 'MFA' });
    await mfaStore.writeAuditEvent(pool, userId, 'PASSKEY_AUTHENTICATION_SUCCEEDED', 'INFO', { passkeyId: passkey.id });

    res.json({ requiresMfa: false, ...session });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Passkey authentication failed.' });
  }
});

router.get('/auth/passkeys', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, friendly_name, device_type, backed_up, created_at, last_used_at FROM user_passkeys WHERE user_id = $1 ORDER BY created_at DESC`,
      [getUserId(req)]
    );

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load passkeys' });
  }
});

router.delete('/auth/passkeys/:passkeyId', requireAuth, requireRecentAuthentication, async (req, res) => {
  try {
    const userId = getUserId(req);
    await pool.query(`DELETE FROM user_passkeys WHERE id = $1 AND user_id = $2`, [req.params.passkeyId, userId]);
    await mfaStore.writeAuditEvent(pool, userId, 'PASSKEY_REMOVED', 'WARNING', { passkeyId: req.params.passkeyId });

    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to remove passkey' });
  }
});

module.exports = router;

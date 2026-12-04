'use strict';
// Verifies a user's current authenticator (TOTP) code for step-up and for security-sensitive MFA changes.
// Fails closed: any missing setting, decryption problem or library error is a failed verification.
const mfaStore = require('./mfa-store');
const {decryptSecret} = require('./mfa-crypto');
const totp = require('./totp');
const totpGuard = require('./totp-guard');

async function mfaEnabledFor(userId) {
  const settings = await mfaStore.getMfaSettings(userId);
  return Boolean(settings?.enabled);
}

// Detailed result: {ok, reason: 'locked'|'invalid'|'replay'|'error', retryAfterSeconds}. The code is single use and repeated
// failures lock the user's step-up (see totp-guard.js).
async function verifyUserTotpDetailed(userId, rawCode) {
  try {
    const wait = await totpGuard.lockoutRemainingSeconds(userId);
    if (wait > 0) return {ok: false, reason: 'locked', retryAfterSeconds: wait};

    const code = String(rawCode || '').replace(/\s/g, '');
    let valid = false;
    if (/^\d{6}$/.test(code)) {
      const settings = await mfaStore.getMfaSettings(userId);
      if (settings?.enabled && settings.totp_secret_ciphertext) {
        const secret = decryptSecret({
          ciphertext: settings.totp_secret_ciphertext,
          iv: settings.totp_secret_iv,
          tag: settings.totp_secret_tag,
          keyVersion: settings.encryption_key_version || 1,
        });
        valid = (await totp.verifyToken(code, secret)) === true;
      }
    }
    if (valid && !(await totpGuard.consumeCode(userId, code))) {
      await totpGuard.recordFailure(userId);
      return {ok: false, reason: 'replay'};
    }
    if (!valid) {
      await totpGuard.recordFailure(userId);
      return {ok: false, reason: 'invalid'};
    }
    await totpGuard.clearFailures(userId);
    return {ok: true};
  } catch {
    return {ok: false, reason: 'error'};
  }
}

async function verifyUserTotp(userId, rawCode) {
  return (await verifyUserTotpDetailed(userId, rawCode)).ok;
}

module.exports = {mfaEnabledFor, verifyUserTotp, verifyUserTotpDetailed};

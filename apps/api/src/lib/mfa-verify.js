'use strict';
// Verifies a user's current authenticator (TOTP) code for step-up and for security-sensitive MFA changes.
// Fails closed: any missing setting, decryption problem or library error is a failed verification.
const mfaStore = require('./mfa-store');
const {decryptSecret} = require('./mfa-crypto');
const totp = require('./totp');

async function mfaEnabledFor(userId) {
  const settings = await mfaStore.getMfaSettings(userId);
  return Boolean(settings?.enabled);
}

async function verifyUserTotp(userId, rawCode) {
  const code = String(rawCode || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  try {
    const settings = await mfaStore.getMfaSettings(userId);
    if (!settings?.enabled || !settings.totp_secret_ciphertext) return false;
    const secret = decryptSecret({
      ciphertext: settings.totp_secret_ciphertext,
      iv: settings.totp_secret_iv,
      tag: settings.totp_secret_tag,
      keyVersion: settings.encryption_key_version || 1,
    });
    return (await totp.verifyToken(code, secret)) === true;
  } catch {
    return false;
  }
}

module.exports = {mfaEnabledFor, verifyUserTotp};

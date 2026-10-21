const crypto = require('crypto');

function getActiveKeyVersion() {
  const value = Number(process.env.MFA_ACTIVE_KEY_VERSION || 1);

  if (!Number.isInteger(value) || value < 1) {
    throw new Error('MFA_ACTIVE_KEY_VERSION must be a positive integer');
  }

  return value;
}

function getKeyByVersion(version) {
  const raw = process.env[`MFA_ENCRYPTION_KEY_V${version}`] || (version === 1 ? process.env.MFA_ENCRYPTION_KEY : undefined);

  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`MFA encryption key version ${version} is not configured`);
    }
    return crypto.createHash('sha256').update(`isavecloud-local-mfa-key-v${version}`).digest();
  }

  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`MFA encryption key version ${version} must decode to 32 bytes`);
  }

  return key;
}

function encryptSecret(value) {
  const keyVersion = getActiveKeyVersion();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKeyByVersion(keyVersion), iv);

  const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    keyVersion,
  };
}

function decryptSecret({ ciphertext, iv, tag, keyVersion = 1 }) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKeyByVersion(keyVersion), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));

  const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]);

  return plaintext.toString('utf8');
}

function shouldRotateKey(storedVersion) {
  return Number(storedVersion || 1) !== getActiveKeyVersion();
}

module.exports = { encryptSecret, decryptSecret, getActiveKeyVersion, getKeyByVersion, shouldRotateKey };

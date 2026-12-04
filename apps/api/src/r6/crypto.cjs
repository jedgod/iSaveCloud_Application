'use strict';
const crypto = require('node:crypto');

const hash = (v) => crypto.createHash('sha256').update(v).digest('hex');
const sha256 = (v) => crypto.createHash('sha256').update(v).digest();
const b64url = (v) => Buffer.from(v, 'base64url');

// `target` is the request target exactly as received (path AND query string), so a query parameter cannot be swapped
// after signing. The body is the exact raw bytes (empty string for no body); it is never re-serialised.
function canonical({ method, target, deviceId, nonce, timestamp, body }) {
  const bodyBytes = Buffer.isBuffer(body) ? body : Buffer.from(body || '');
  return ['R6-V2', String(method).toUpperCase(), target, deviceId, String(timestamp), nonce, hash(bodyBytes)].join('\n');
}

function isP256(key) {
  return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
}

// Android Keystore / Secure Enclave produce DER-encoded ECDSA signatures over SHA-256 of the message.
function verifyP256(publicKeyPem, message, signature) {
  try {
    const key = crypto.createPublicKey(publicKeyPem);
    if (!isP256(key)) return false;
    const sig = b64url(signature);
    if (sig.length < 8 || sig.length > 80) return false;
    return crypto.verify('sha256', Buffer.from(message), key, sig);
  } catch {
    return false;
  }
}

function spkiFingerprint(publicKeyPem) {
  const key = crypto.createPublicKey(publicKeyPem);
  if (!isP256(key)) throw Object.assign(new Error('BAD_KEY'), { status: 400, code: 'BAD_KEY' });
  return hash(key.export({ type: 'spki', format: 'der' }));
}

module.exports = { hash, sha256, canonical, verifyP256, spkiFingerprint, isP256 };

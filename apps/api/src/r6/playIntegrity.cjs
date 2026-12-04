'use strict';
/**
 * Google Play Integrity: verdict validation plus a decoder that calls Google's server-side decode endpoint.
 * Play Integrity says whether the APP and DEVICE look genuine; it does NOT prove where an app-generated key lives, so it
 * supplements Android key attestation and never replaces it. The token is never decoded or trusted client-side.
 */
const crypto = require('node:crypto');

const reject = (code, message) => Object.assign(new Error(message || code), { status: 403, code });
const b64urlDigest = (v) => crypto.createHash('sha256').update(v).digest('base64url');

function validatePlayIntegrityVerdict(payload, { expectedPackage, challenge, allowedCertDigests = [], maxAgeMs = 120000, now = Date.now(), requireStrong = false }) {
  const details = payload?.requestDetails;
  if (!details || details.requestPackageName !== expectedPackage) throw reject('INTEGRITY_WRONG_APP', 'Integrity verdict is for a different app');
  const bound = details.nonce === challenge || details.requestHash === b64urlDigest(challenge);
  if (!bound) throw reject('INTEGRITY_CHALLENGE_MISMATCH', 'Integrity verdict is not bound to this challenge');
  const ts = Number(details.timestampMillis);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > maxAgeMs) throw reject('INTEGRITY_STALE', 'Integrity verdict is stale');
  const app = payload.appIntegrity || {};
  if (app.appRecognitionVerdict !== 'PLAY_RECOGNIZED' || app.packageName !== expectedPackage) throw reject('INTEGRITY_APP_NOT_RECOGNIZED', 'App is not recognised by Google Play');
  if (allowedCertDigests.length) {
    const digests = (app.certificateSha256Digest || []).map((d) => Buffer.from(d, 'base64url').toString('hex'));
    if (!digests.some((d) => allowedCertDigests.map((a) => a.toLowerCase()).includes(d))) throw reject('INTEGRITY_WRONG_SIGNER', 'App signing certificate is not allowed');
  }
  const verdicts = payload.deviceIntegrity?.deviceRecognitionVerdict || [];
  if (!verdicts.includes('MEETS_DEVICE_INTEGRITY')) throw reject('INTEGRITY_DEVICE_FAILED', 'Device does not meet device integrity');
  if (requireStrong && !verdicts.includes('MEETS_STRONG_INTEGRITY')) throw reject('INTEGRITY_NOT_STRONG', 'Strong integrity is required');
  return true;
}

function createGoogleDecoder({ serviceAccount, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) return undefined;
  let cached;
  async function accessToken() {
    if (cached && cached.expires > now() + 60000) return cached.token;
    const iat = Math.floor(now() / 1000);
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: serviceAccount.client_email, scope: 'https://www.googleapis.com/auth/playintegrity', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
    const signature = crypto.sign('sha256', Buffer.from(unsigned), serviceAccount.private_key).toString('base64url');
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw reject('INTEGRITY_AUTH_FAILED', 'Could not authenticate to the Play Integrity service');
    const body = await res.json();
    cached = { token: body.access_token, expires: now() + Number(body.expires_in || 3000) * 1000 };
    return cached.token;
  }
  return async function decode(token, packageName) {
    const res = await fetchImpl(`https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`, {
      method: 'POST', headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ integrity_token: token }), signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw reject('INTEGRITY_DECODE_FAILED', 'Play Integrity token could not be decoded');
    return (await res.json()).tokenPayloadExternal;
  };
}

// verifyIntegrity hook for the Android adapter. `required` with no decoder fails closed.
function createIntegrityVerifier({ decode, required = false, allowedCertDigests, requireStrong }) {
  return async ({ token, challenge, expectedPackage }) => {
    if (!token) {
      if (required) throw reject('INTEGRITY_REQUIRED', 'A Play Integrity token is required');
      return;
    }
    if (!decode) throw Object.assign(new Error('Integrity verifier unavailable'), { status: 503, code: 'ATTESTATION_UNAVAILABLE' });
    validatePlayIntegrityVerdict(await decode(token, expectedPackage), { expectedPackage, challenge, allowedCertDigests, requireStrong });
  };
}

module.exports = { validatePlayIntegrityVerdict, createGoogleDecoder, createIntegrityVerifier };

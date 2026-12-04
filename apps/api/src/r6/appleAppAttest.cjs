'use strict';
/**
 * Apple App Attest verification (attestation + per-request assertions), following Apple's "Validating apps that connect to
 * your server". Offline; the Apple App Attestation Root CA is PINNED by configuration. With no root configured every
 * enrollment is rejected (fail closed). The App Attest key is not exportable: after enrollment, requests carry an ASSERTION
 * instead of a plain ECDSA signature, and the assertion counter must increase.
 */
const crypto = require('node:crypto');
const { readTlv, children, derOid, decodeCbor } = require('./codec.cjs');
const { sha256, hash } = require('./crypto.cjs');
const { certExtensions } = require('./androidKeyAttestation.cjs');

const OID_NONCE = '1.2.840.113635.100.8.2';
const AAGUID_PROD = Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]);
const AAGUID_DEV = Buffer.from('appattestdevelop');
const reject = (code, message) => Object.assign(new Error(message || code), { status: 403, code });

function parseAuthData(authData) {
  if (authData.length < 37) throw reject('APPLE_BAD_AUTHDATA');
  const out = { rpIdHash: authData.subarray(0, 32), flags: authData[32], counter: authData.readUInt32BE(33) };
  if (authData.length > 37) {
    if (authData.length < 55) throw reject('APPLE_BAD_AUTHDATA');
    const credLen = authData.readUInt16BE(53);
    if (authData.length < 55 + credLen) throw reject('APPLE_BAD_AUTHDATA');
    out.aaguid = authData.subarray(37, 53);
    out.credentialId = authData.subarray(55, 55 + credLen);
  }
  return out;
}

const uncompressedPoint = (publicKey) => {
  const jwk = publicKey.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
};

function verifyAppleAttestation({ attestation, challenge, keyId, appId, roots, allowDevelopment = false, now = Date.now() }) {
  if (!Array.isArray(roots) || roots.length === 0) throw Object.assign(new Error('Attestation verifier unavailable'), { status: 503, code: 'ATTESTATION_UNAVAILABLE' });
  let obj;
  try {
    obj = decodeCbor(Buffer.from(attestation, 'base64'));
  } catch {
    throw reject('APPLE_BAD_EVIDENCE');
  }
  if (obj.fmt !== 'apple-appattest' || !Buffer.isBuffer(obj.authData) || !Array.isArray(obj.attStmt?.x5c) || obj.attStmt.x5c.length < 2 || obj.attStmt.x5c.length > 4) throw reject('APPLE_BAD_EVIDENCE');

  const certs = obj.attStmt.x5c.map((der) => new crypto.X509Certificate(der));
  for (const c of certs) if (new Date(c.validFrom).getTime() > now || new Date(c.validTo).getTime() < now) throw reject('APPLE_CERT_EXPIRED');
  for (let i = 0; i < certs.length - 1; i += 1) if (!certs[i].verify(certs[i + 1].publicKey) || !certs[i].checkIssued(certs[i + 1])) throw reject('APPLE_BAD_CHAIN');
  const top = certs[certs.length - 1];
  if (!roots.some((r) => r.fingerprint256 === top.fingerprint256 || (top.verify(r.publicKey) && top.checkIssued(r)))) throw reject('APPLE_UNTRUSTED_ROOT');

  const clientDataHash = sha256(Buffer.from(challenge, 'utf8'));
  const nonce = sha256(Buffer.concat([obj.authData, clientDataHash]));
  const nonceExt = certExtensions(certs[0]).get(OID_NONCE);
  if (!nonceExt) throw reject('APPLE_NO_NONCE');
  // Extension value: SEQUENCE { [1] EXPLICIT { OCTET STRING nonce } }
  let certNonceBytes = null;
  try {
    const tagged = children(readTlv(nonceExt).value)[0];
    certNonceBytes = readTlv(tagged.value).value;
  } catch {
    throw reject('APPLE_NO_NONCE');
  }
  if (!certNonceBytes || !Buffer.from(certNonceBytes).equals(nonce)) throw reject('APPLE_NONCE_MISMATCH');

  const point = uncompressedPoint(certs[0].publicKey);
  const keyIdBytes = Buffer.from(keyId, 'base64');
  if (!sha256(point).equals(keyIdBytes)) throw reject('APPLE_KEY_ID_MISMATCH');

  const auth = parseAuthData(obj.authData);
  if (!auth.rpIdHash.equals(sha256(Buffer.from(appId, 'utf8')))) throw reject('APPLE_WRONG_APP');
  if (auth.counter !== 0) throw reject('APPLE_BAD_COUNTER');
  if (!auth.aaguid || !(auth.aaguid.equals(AAGUID_PROD) || (allowDevelopment && auth.aaguid.equals(AAGUID_DEV)))) throw reject('APPLE_BAD_ENVIRONMENT');
  if (!auth.credentialId || !auth.credentialId.equals(keyIdBytes)) throw reject('APPLE_CREDENTIAL_MISMATCH');

  return { publicKeyPem: certs[0].publicKey.export({ type: 'spki', format: 'pem' }), keyId };
}

// Assertion = CBOR { signature, authenticatorData }; signed over SHA-256(authenticatorData || SHA-256(clientData)).
function verifyAppleAssertion({ assertion, message, publicKeyPem, appId, previousCounter }) {
  let obj;
  try {
    obj = decodeCbor(Buffer.from(assertion, 'base64url'));
  } catch {
    throw reject('APPLE_BAD_ASSERTION');
  }
  if (!Buffer.isBuffer(obj.signature) || !Buffer.isBuffer(obj.authenticatorData)) throw reject('APPLE_BAD_ASSERTION');
  const auth = parseAuthData(obj.authenticatorData);
  if (!auth.rpIdHash.equals(sha256(Buffer.from(appId, 'utf8')))) throw reject('APPLE_WRONG_APP');
  if (!(auth.counter > Number(previousCounter))) throw reject('APPLE_COUNTER_REPLAY');
  const nonce = sha256(Buffer.concat([obj.authenticatorData, sha256(Buffer.from(message))]));
  const ok = crypto.verify('sha256', nonce, crypto.createPublicKey(publicKeyPem), obj.signature);
  if (!ok) throw reject('APPLE_BAD_ASSERTION_SIGNATURE');
  return { counter: auth.counter };
}

// Evidence is JSON: {"keyId":"<base64>","attestation":"<base64 CBOR>"}. The enrolled public key must be the attested leaf key.
function createAppleAdapter({ roots, allowDevelopment = false } = {}) {
  if (!roots || roots.length === 0) return undefined;
  return async (input) => {
    let evidence;
    try {
      evidence = JSON.parse(input.evidence);
    } catch {
      throw reject('APPLE_BAD_EVIDENCE');
    }
    const attested = verifyAppleAttestation({ attestation: evidence.attestation, challenge: input.challenge, keyId: evidence.keyId, appId: input.expectedAppId, roots, allowDevelopment });
    // The key comes from the verified attestation certificate. If a client key was sent anyway it must be that key.
    if (input.publicKeyPem) {
      const given = crypto.createPublicKey(input.publicKeyPem).export({ type: 'spki', format: 'der' });
      if (!crypto.createPublicKey(attested.publicKeyPem).export({ type: 'spki', format: 'der' }).equals(given)) throw reject('APPLE_KEY_MISMATCH');
    }
    return { verified: true, challenge: input.challenge, deviceId: input.deviceId, appId: input.expectedAppId, keyFingerprint: input.keyFingerprint, publicKeyPem: attested.publicKeyPem, evidenceHash: hash(input.evidence), providerKeyId: attested.keyId };
  };
}

module.exports = { verifyAppleAttestation, verifyAppleAssertion, createAppleAdapter, parseAuthData, derOid };

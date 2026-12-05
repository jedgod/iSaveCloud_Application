'use strict';
/**
 * Android Keystore key attestation verifier (offline; no network).
 * Proves, from a certificate chain rooted in a PINNED Google attestation root, that the enrolled public key was generated
 * inside the device's TEE/StrongBox for THIS challenge, on a verified-boot, locked device, by THIS app (package + signing cert).
 * The pinned roots are supplied by configuration; with none configured every enrollment is rejected (fail closed).
 */
const crypto = require('node:crypto');
const { readTlv, children, derInt, derOid } = require('./codec.cjs');
const { sha256, hash } = require('./crypto.cjs');

const OID_KEY_DESCRIPTION = '1.3.6.1.4.1.11129.2.1.17';
const TAG_ROOT_OF_TRUST = 704;
const TAG_APPLICATION_ID = 709;
const SECURITY_LEVEL = { SOFTWARE: 0, TRUSTED_ENVIRONMENT: 1, STRONGBOX: 2 };
const VERIFIED_BOOT = { VERIFIED: 0 };

const reject = (code, message) => Object.assign(new Error(message || code), { status: 403, code });

function loadCert(der) {
  try {
    return new crypto.X509Certificate(der);
  } catch {
    throw reject('ATTESTATION_BAD_CERT', 'Attestation certificate could not be parsed');
  }
}

function certExtensions(cert) {
  const tbs = readTlv(readTlv(cert.raw).value).raw; // Certificate -> tbsCertificate (first child)
  const parts = children(readTlv(tbs).value);
  const ext = parts.find((p) => p.cls === 2 && p.tag === 3); // [3] EXPLICIT extensions
  const out = new Map();
  if (!ext) return out;
  for (const e of children(readTlv(ext.value).value)) {
    const f = children(e.value);
    const oid = derOid(f[0].value);
    const valueTlv = f[f.length - 1]; // OCTET STRING (critical flag, when present, sits in between)
    out.set(oid, valueTlv.value);
  }
  return out;
}

function parseRootOfTrust(list) {
  const entry = list.find((c) => c.cls === 2 && c.tag === TAG_ROOT_OF_TRUST);
  if (!entry) return null;
  const seq = children(readTlv(entry.value).value);
  return { deviceLocked: seq[1]?.value[0] === 0xff, verifiedBootState: derInt(seq[2]?.value || Buffer.from([255])) };
}

function parseApplicationId(list) {
  const entry = list.find((c) => c.cls === 2 && c.tag === TAG_APPLICATION_ID);
  if (!entry) return null;
  const octets = readTlv(entry.value).value; // OCTET STRING wrapping a SEQUENCE
  const seq = children(readTlv(octets).value);
  const packages = children(seq[0].value).map((info) => children(info.value)[0].value.toString('utf8'));
  const digests = children(seq[1]?.value || Buffer.alloc(0)).map((d) => d.value.toString('hex'));
  return { packages, digests };
}

function parseKeyDescription(der) {
  const f = children(readTlv(der).value);
  // attestationVersion, attestationSecurityLevel, keymasterVersion, keymasterSecurityLevel, challenge, uniqueId, softwareEnforced, teeEnforced
  if (f.length < 8) throw reject('ATTESTATION_BAD_EXTENSION', 'Key description is incomplete');
  const software = children(f[6].value);
  const tee = children(f[7].value);
  return {
    attestationVersion: derInt(f[0].value),
    attestationSecurityLevel: derInt(f[1].value),
    keymasterSecurityLevel: derInt(f[3].value),
    challenge: Buffer.from(f[4].value),
    rootOfTrust: parseRootOfTrust(tee) || parseRootOfTrust(software),
    rootOfTrustInTee: Boolean(parseRootOfTrust(tee)),
    applicationId: parseApplicationId(software) || parseApplicationId(tee),
  };
}

function verifyChain(certs, roots, now) {
  if (certs.length < 2 || certs.length > 6) throw reject('ATTESTATION_BAD_CHAIN', 'Unexpected certificate chain length');
  // A device may end its chain with its own copy of a Google root. Factory-provisioned devices keep doing that after Google re-issues the root with the same
  // key and a later expiry (the copy on 2019-era devices expired 2026-05-24; the pinned re-issue runs to 2042). As in RFC 5280 path validation, the trust
  // anchor's dates are the ones that count: if the top certificate is a self-signed copy of a pinned root (same name and same key), the PINNED root's validity
  // is checked instead of the copy's. Every other certificate, and any certificate that is not such a copy, keeps its own strict date check.
  const spki = (c) => c.publicKey.export({ type: 'spki', format: 'der' });
  const pinnedCopy = (c) => (c.checkIssued(c) && c.verify(c.publicKey) ? roots.find((r) => r.subject === c.subject && spki(r).equals(spki(c))) : undefined);
  // The leaf (index 0) is the certificate the device's secure hardware writes for the new key. Some pre-KeyMint TEEs ignore the requested dates and write
  // an impossible validity (seen on an LG LM-X320, Android 10: 1970-01-01 to 1969-12-31). Such dates state nothing, so they are not checked; the leaf is
  // still authenticated by the signature chain, and its freshness comes from the single-use attestation challenge. Only that impossible case is excused: a
  // leaf with ordinary dates that is expired or not yet valid is still refused, and every other certificate keeps its strict date check.
  const unsetLeafDates = (c) => new Date(c.validTo).getTime() < new Date(c.validFrom).getTime();
  certs.forEach((c, i) => {
    if (i === 0 && unsetLeafDates(c)) return;
    const dates = (i === certs.length - 1 && pinnedCopy(c)) || c;
    if (new Date(dates.validFrom).getTime() > now || new Date(dates.validTo).getTime() < now) {
      // Name the certificate (position, issuer, dates: all public) so an operator can tell an expired device certificate from a clock problem.
      throw reject('ATTESTATION_CERT_EXPIRED', `Certificate ${i} of ${certs.length} in the chain is not valid now (issuer ${c.issuer.replace(/\n/g, ', ')}; valid ${dates.validFrom} to ${dates.validTo})`);
    }
  });
  for (let i = 0; i < certs.length - 1; i += 1) {
    if (!certs[i].verify(certs[i + 1].publicKey) || !certs[i].checkIssued(certs[i + 1])) throw reject('ATTESTATION_BAD_CHAIN', 'Certificate chain signature check failed');
  }
  const top = certs[certs.length - 1];
  const anchor = roots.find((root) => root.fingerprint256 === top.fingerprint256 || (top.verify(root.publicKey) && top.checkIssued(root)));
  if (!anchor) throw reject('ATTESTATION_UNTRUSTED_ROOT', 'Chain does not end in a trusted attestation root');
  return anchor;
}

/**
 * @param {object} p
 * @param {string[]} p.chain         base64 DER certificates, leaf first
 * @param {string} p.challenge       the server challenge the app passed to setAttestationChallenge (UTF-8)
 * @param {string} p.publicKeyPem    the key being enrolled
 * @param {string} p.expectedPackage
 * @param {string[]} [p.allowedCertDigests] hex SHA-256 digests of the app signing certificate(s); REQUIRED in production
 * @param {crypto.X509Certificate[]} p.roots pinned attestation roots
 * @param {(serialHex:string)=>boolean|Promise<boolean>} [p.isRevoked] optional Google attestation status list lookup
 * @param {crypto.X509Certificate[]} [p.emulatorRoots] TEST ONLY (see providers.cjs): Android emulator attestation roots. A chain ending in one of these
 *   skips only the hardware checks (security level, hardware root of trust, verified boot), which an emulator cannot pass. Chain signatures, the key,
 *   the challenge, the app package and the signing certificate are still enforced. A chain ending in a Google root is never relaxed.
 */
async function verifyAndroidKeyAttestation(p) {
  if (!Array.isArray(p.roots) || p.roots.length === 0) throw Object.assign(new Error('Attestation verifier unavailable'), { status: 503, code: 'ATTESTATION_UNAVAILABLE' });
  if (!Array.isArray(p.chain) || p.chain.some((c) => typeof c !== 'string' || c.length > 8192)) throw reject('ATTESTATION_BAD_CHAIN');
  const now = p.now ?? Date.now();
  const certs = p.chain.map((c) => loadCert(Buffer.from(c, 'base64')));
  const emulatorRoots = Array.isArray(p.emulatorRoots) ? p.emulatorRoots : [];
  let anchor;
  try {
    anchor = verifyChain(certs, [...p.roots, ...emulatorRoots], now);
  } catch (error) {
    if (error.code === 'ATTESTATION_UNTRUSTED_ROOT' && typeof p.onUntrustedRoot === 'function') p.onUntrustedRoot(certs[certs.length - 1]);
    throw error;
  }
  const emulator = emulatorRoots.includes(anchor);

  const leaf = certs[0];
  const enrolled = crypto.createPublicKey(p.publicKeyPem).export({ type: 'spki', format: 'der' });
  if (!Buffer.from(leaf.publicKey.export({ type: 'spki', format: 'der' })).equals(enrolled)) throw reject('ATTESTATION_KEY_MISMATCH', 'Attested key is not the enrolled key');

  const ext = certExtensions(leaf).get(OID_KEY_DESCRIPTION);
  if (!ext) throw reject('ATTESTATION_NO_EXTENSION', 'Leaf certificate carries no key attestation');
  const kd = parseKeyDescription(ext);

  if (!kd.challenge.equals(Buffer.from(p.challenge, 'utf8'))) throw reject('ATTESTATION_CHALLENGE_MISMATCH', 'Attestation challenge does not match');
  if (!emulator) {
    if (kd.attestationSecurityLevel < SECURITY_LEVEL.TRUSTED_ENVIRONMENT || kd.keymasterSecurityLevel < SECURITY_LEVEL.TRUSTED_ENVIRONMENT) throw reject('ATTESTATION_SOFTWARE_ONLY', 'Key is not hardware-backed');
    if (p.requireStrongBox && kd.attestationSecurityLevel < SECURITY_LEVEL.STRONGBOX) throw reject('ATTESTATION_NO_STRONGBOX', 'StrongBox is required');
    if (!kd.rootOfTrust || !kd.rootOfTrustInTee) throw reject('ATTESTATION_NO_ROOT_OF_TRUST', 'No hardware-enforced root of trust');
    if (kd.rootOfTrust.verifiedBootState !== VERIFIED_BOOT.VERIFIED || !kd.rootOfTrust.deviceLocked) throw reject('ATTESTATION_BOOT_NOT_VERIFIED', 'Device is not in a verified, locked boot state');
  }
  if (!kd.applicationId || !kd.applicationId.packages.includes(p.expectedPackage) || kd.applicationId.packages.length !== 1) throw reject('ATTESTATION_WRONG_APP', 'Key was not created by the expected app');
  const allowed = (p.allowedCertDigests || []).map((d) => d.toLowerCase());
  // An approved application identity (p.exactDigests) must be signed ONLY by registered certificates: every attested digest has to be listed, and there must be one.
  if (p.exactDigests) {
    const attested = kd.applicationId.digests;
    if (!allowed.length || !attested.length || !attested.every((d) => allowed.includes(d))) throw reject('ATTESTATION_WRONG_SIGNER', 'App signing certificate is not allowed');
  } else if (allowed.length && !kd.applicationId.digests.some((d) => allowed.includes(d))) throw reject('ATTESTATION_WRONG_SIGNER', 'App signing certificate is not allowed');
  // Google's status list covers the leaf and the intermediates: every certificate in the chain is checked.
  if (p.isRevoked) for (const c of certs) if (await p.isRevoked(c.serialNumber.toLowerCase())) throw reject('ATTESTATION_REVOKED', 'An attestation certificate is revoked');

  return {
    appId: p.expectedPackage,
    securityLevel: kd.attestationSecurityLevel,
    attestationVersion: kd.attestationVersion,
    leafSerial: leaf.serialNumber.toLowerCase(),
    emulatorTest: emulator,
  };
}

// Adapter in the shape providers.cjs expects. Evidence is JSON: {"chain":["<b64 DER leaf>", ...], "integrityToken"?: "..."}.
function createAndroidAdapter({ roots, allowedCertDigests, requireStrongBox = false, isRevoked, verifyIntegrity, emulatorRoots, onUntrustedRoot } = {}) {
  if (!roots || roots.length === 0) return undefined;
  return async (input) => {
    let evidence;
    try {
      evidence = JSON.parse(input.evidence);
    } catch {
      throw reject('ATTESTATION_BAD_EVIDENCE');
    }
    const key = await verifyAndroidKeyAttestation({
      chain: evidence.chain, challenge: input.challenge, publicKeyPem: input.publicKeyPem, expectedPackage: input.expectedAppId,
      allowedCertDigests: input.allowedCertDigests || allowedCertDigests, exactDigests: Array.isArray(input.allowedCertDigests), roots, requireStrongBox, isRevoked,
      emulatorRoots, onUntrustedRoot,
    });
    // Play Integrity (when configured) is an additional device/app-genuineness signal; it does not replace key attestation.
    if (verifyIntegrity) await verifyIntegrity({ token: evidence.integrityToken, challenge: input.challenge, expectedPackage: input.expectedAppId });
    return {
      verified: true, challenge: input.challenge, deviceId: input.deviceId, appId: key.appId, keyFingerprint: input.keyFingerprint,
      // An emulator-attested key is marked in r6_device_keys.provider_key_id, so it can never be mistaken for a hardware-attested one.
      evidenceHash: hash(input.evidence), providerKeyId: key.emulatorTest ? `emulator-test:${key.leafSerial}` : key.leafSerial,
    };
  };
}

module.exports = { verifyAndroidKeyAttestation, createAndroidAdapter, parseKeyDescription, certExtensions, OID_KEY_DESCRIPTION, sha256 };

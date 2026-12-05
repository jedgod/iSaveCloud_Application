'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createAndroidAdapter } = require('./androidKeyAttestation.cjs');
const { createAppleAdapter } = require('./appleAppAttest.cjs');
const { createGoogleDecoder, createIntegrityVerifier } = require('./playIntegrity.cjs');
const { createGoogleRevocationChecker } = require('./revocation.cjs');

// Deliberately fail closed: a platform with no verifier cannot enroll. NEVER trust decoded client JSON or an unverified token.
function createProviderVerifiers({ android, ios } = {}) {
  return {
    async verify(input) {
      const adapter = input.platform === 'android' ? android : input.platform === 'ios' ? ios : null;
      if (typeof adapter !== 'function') throw Object.assign(new Error('Attestation verifier unavailable'), { status: 503, code: 'ATTESTATION_UNAVAILABLE' });
      const result = await adapter(input);
      if (!result || result.verified !== true || result.challenge !== input.challenge || result.deviceId !== input.deviceId
        || result.appId !== input.expectedAppId || (input.keyFingerprint !== undefined && result.keyFingerprint !== input.keyFingerprint) || !result.evidenceHash) {
        throw Object.assign(new Error('Attestation rejected'), { status: 403, code: 'ATTESTATION_REJECTED' });
      }
      return result;
    },
  };
}

function pemBundle(env, pemName, fileName) {
  const text = env[pemName] || (env[fileName] ? fs.readFileSync(env[fileName], 'utf8') : '');
  const certs = String(text).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  return certs.map((pem) => new crypto.X509Certificate(pem));
}
const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

// One shared checker so its cache survives across enrollments. Enabled with R6_ANDROID_REVOCATION_CHECK=true (fails closed when Google's list is unreachable).
let sharedRevocation;
function revocationChecker(env) {
  if (env.R6_ANDROID_REVOCATION_CHECK !== 'true') return undefined;
  sharedRevocation = sharedRevocation || createGoogleRevocationChecker();
  return sharedRevocation;
}

/**
 * Builds the verifiers from configuration. Trust anchors are NOT bundled: supply Google's hardware-attestation roots and the
 * Apple App Attestation Root CA yourself, from the vendors' published sources. Anything missing leaves that platform disabled.
 *   R6_ANDROID_ROOTS_PEM | R6_ANDROID_ROOTS_FILE        pinned Google attestation roots
 *   R6_ANDROID_APP_ID (default com.isavecloud.mobile)   R6_ANDROID_CERT_DIGESTS  hex SHA-256 of the app signing cert(s)
 *   R6_ANDROID_REQUIRE_STRONGBOX=true                   R6_ANDROID_REVOCATION_CHECK=true  (Google attestation status list)
 *   R6_PLAY_INTEGRITY_REQUIRED=true                     R6_PLAY_INTEGRITY_SA_FILE
 *   R6_APPLE_ROOT_PEM | R6_APPLE_ROOT_FILE              pinned Apple App Attestation Root CA
 *   R6_IOS_APP_ID  (TEAMID.bundle.id)                   R6_IOS_ALLOW_DEVELOPMENT=true  (never in production)
 *
 * TEST ONLY: R6_ANDROID_EMULATOR_TEST=true lets an Android emulator enroll (software key, emulator attestation root from
 * R6_ANDROID_EMULATOR_ROOTS_FILE) for the disposable remote-lock test. It takes effect only when ALL of these hold, and is ignored otherwise:
 * NODE_ENV is not production, and DATABASE_URL names a database ending in _remote_test. In that mode a rejected chain's top certificate
 * (public) is logged so the emulator root can be pinned. See emulatorTestMode().
 */
function emulatorTestMode(env = process.env) {
  if (env.R6_ANDROID_EMULATOR_TEST !== 'true' || env.NODE_ENV === 'production') return false;
  try { return /_remote_test$/.test(decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1))); } catch { return false; }
}

function createConfiguredVerifiers(env = process.env) {
  const androidRoots = pemBundle(env, 'R6_ANDROID_ROOTS_PEM', 'R6_ANDROID_ROOTS_FILE');
  const emulator = emulatorTestMode(env);
  const emulatorRoots = emulator ? pemBundle(env, 'R6_ANDROID_EMULATOR_ROOTS_PEM', 'R6_ANDROID_EMULATOR_ROOTS_FILE') : [];
  if (emulator) console.warn(`[r6] TEST ONLY: Android emulator attestation accepted for this disposable test database (${emulatorRoots.length} pinned emulator root(s)).`);
  const onUntrustedRoot = emulator ? (top) => console.warn(`[r6] emulator test: chain ended in an unpinned root ${top.subject.replace(/\n/g, ', ')} sha256=${top.fingerprint256}\n${top.toString()}`) : undefined;
  const appleRoots = pemBundle(env, 'R6_APPLE_ROOT_PEM', 'R6_APPLE_ROOT_FILE');
  const digests = list(env.R6_ANDROID_CERT_DIGESTS);
  const serviceAccount = env.R6_PLAY_INTEGRITY_SA_FILE ? JSON.parse(fs.readFileSync(env.R6_PLAY_INTEGRITY_SA_FILE, 'utf8')) : null;
  const integrityRequired = env.R6_PLAY_INTEGRITY_REQUIRED === 'true';
  const verifyIntegrity = (serviceAccount || integrityRequired)
    ? createIntegrityVerifier({ decode: serviceAccount ? createGoogleDecoder({ serviceAccount }) : undefined, required: integrityRequired, allowedCertDigests: digests })
    : undefined;
  return {
    providerVerifiers: createProviderVerifiers({
      android: createAndroidAdapter({ roots: androidRoots, allowedCertDigests: digests, requireStrongBox: env.R6_ANDROID_REQUIRE_STRONGBOX === 'true', verifyIntegrity, isRevoked: revocationChecker(env), emulatorRoots, onUntrustedRoot }),
      ios: createAppleAdapter({ roots: appleRoots, allowDevelopment: env.R6_IOS_ALLOW_DEVELOPMENT === 'true' && env.NODE_ENV !== 'production' }),
    }),
    // The enrollment-authorized agent path passes its own application (package + digests) per request; these are the legacy single-app settings.
    expectedAppIds: { android: env.R6_ANDROID_APP_ID || 'com.isavecloud.mobile', ios: env.R6_IOS_APP_ID || '' },
  };
}

module.exports = { createProviderVerifiers, createConfiguredVerifiers, emulatorTestMode };

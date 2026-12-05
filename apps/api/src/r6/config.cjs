'use strict';
/** Startup review of R6 configuration. Returns problems; the server logs them and refuses to start when R6_STRICT_BOOT=true. */
function r6ConfigProblems(env = process.env) {
  const problems = [];
  const production = env.NODE_ENV === 'production';
  const mode = String(env.R6_AGENT_SIGNING || 'enrolled').toLowerCase();
  const has = (k) => Boolean(env[k]);
  if (production && mode !== 'required') problems.push(`R6_AGENT_SIGNING must be "required" in production (currently "${mode}")`);
  if (!['off', 'enrolled', 'required'].includes(mode)) problems.push('R6_AGENT_SIGNING has an unknown value');
  const androidReady = has('R6_ANDROID_ROOTS_PEM') || has('R6_ANDROID_ROOTS_FILE');
  const iosReady = has('R6_APPLE_ROOT_PEM') || has('R6_APPLE_ROOT_FILE');
  if (production && !androidReady && !iosReady) problems.push('no attestation trust anchor is configured, so no device can enroll');
  if (androidReady && !has('R6_ANDROID_CERT_DIGESTS')) problems.push('R6_ANDROID_CERT_DIGESTS (release signing certificate SHA-256) is not set');
  if (androidReady && env.R6_ANDROID_REVOCATION_CHECK !== 'true') problems.push('R6_ANDROID_REVOCATION_CHECK is not enabled');
  if (iosReady && !has('R6_IOS_APP_ID')) problems.push('R6_IOS_APP_ID (TEAMID.bundle.id) is not set');
  if (production && env.R6_IOS_ALLOW_DEVELOPMENT === 'true') problems.push('R6_IOS_ALLOW_DEVELOPMENT must not be set in production');
  if (production && (env.R6_ANDROID_EMULATOR_TEST === 'true' || has('R6_ANDROID_EMULATOR_ROOTS_FILE') || has('R6_ANDROID_EMULATOR_ROOTS_PEM'))) problems.push('R6_ANDROID_EMULATOR_TEST and emulator attestation roots must not be set in production');
  if (env.R6_EXTERNAL_PATH_PREFIX && !/^(\/(?!\.\.?(?:\/|$))[A-Za-z0-9._~-]+)*$/.test(env.R6_EXTERNAL_PATH_PREFIX)) problems.push('R6_EXTERNAL_PATH_PREFIX is not a valid path prefix');
  return problems;
}

module.exports = { r6ConfigProblems };

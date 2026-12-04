'use strict';
const {r6ConfigProblems} = require('../r6/config.cjs');
function productionConfigProblems(env = process.env) {
  if (env.NODE_ENV !== 'production') return [];
  const problems = [];
  if (env.COMMAND_POLICY_REQUIRE_ATTESTATION !== undefined && env.COMMAND_POLICY_REQUIRE_ATTESTATION !== 'true') problems.push('COMMAND_POLICY_REQUIRE_ATTESTATION cannot disable production attestation');
  const access = env.JWT_SECRET || env.AUTH_TOKEN_SECRET || '';
  const secrets = {JWT_SECRET: access, REFRESH_TOKEN_PEPPER: env.REFRESH_TOKEN_PEPPER};
  // Identifier key names are validated by the identifier service; avoid assuming an alternate configured key format.
  for (const [name, value] of Object.entries(secrets)) {
    if (!value || value.length < 32 || /^(test|change.?me|example|development|local)/i.test(value)) problems.push(`${name} must be a dedicated secret of at least 32 characters`);
  }
  if (access && access === env.REFRESH_TOKEN_PEPPER) problems.push('Access and refresh secrets must be different');
  if (env.DEVICE_IDENTIFIER_HMAC_KEY && [access,env.REFRESH_TOKEN_PEPPER].includes(env.DEVICE_IDENTIFIER_HMAC_KEY)) problems.push('Identifier hashing requires a separate dedicated secret');
  for (const name of ['AUTH_RATE_LIMIT_MAX','OCR_RATE_LIMIT_MAX','R7_RATE_LIMIT_MAX','STEP_UP_MAX_AGE_SECONDS','ACCESS_TOKEN_TTL_SECONDS','MFA_CHALLENGE_TTL_SECONDS','LOCATION_RETENTION_DAYS']) {
    if (env[name] !== undefined && (!Number.isFinite(Number(env[name])) || Number(env[name]) <= 0 || Number(env[name]) > 1000000)) problems.push(`${name} must be a finite positive limit`);
  }
  for (const flag of ['ALLOW_DEV_AUTH', 'ENABLE_DEMO_AUTH', 'R6_IOS_ALLOW_DEVELOPMENT']) if (env[flag] === 'true') problems.push(`${flag} must be disabled`);
  for (const name of ['CORS_ALLOWED_ORIGINS', 'PUBLIC_WEB_URL']) {
    const values = String(env[name] || '').split(',').filter(Boolean);
    if (!values.length || values.some(value => { try { const u = new URL(value.trim()); return u.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || u.origin !== value.trim(); } catch { return true; } })) problems.push(`${name} must explicitly name HTTPS production origins`);
  }
  if (env.AUTH_TRUST_INGRESS_HEADERS === 'true' && (!env.AUTH_CONTEXT_PROXY_SECRET || env.AUTH_CONTEXT_PROXY_SECRET.length < 32)) problems.push('Trusted ingress requires AUTH_CONTEXT_PROXY_SECRET of at least 32 characters');
  return [...problems, ...r6ConfigProblems(env)];
}
function assertProductionConfig(env = process.env) {
  const problems = productionConfigProblems(env);
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join('; ')}`);
}
module.exports = {productionConfigProblems, assertProductionConfig};

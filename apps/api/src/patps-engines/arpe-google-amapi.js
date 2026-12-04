'use strict';
/**
 * Android Management API (AMAPI) client for ARPE. NOT verified against live Google: no enterprise, service account or device has been connected, so every field name below
 * comes from the public reference and must be checked against a real enterprise before this provider is trusted. Until then the production gate stays closed.
 *
 * Configuration (all required; any missing -> the provider is null and the server fails closed):
 *   ARPE_AMAPI_ENTERPRISE            enterprises/<id>
 *   ARPE_AMAPI_SERVICE_ACCOUNT_JSON  the service account key JSON (kept in secrets management, never in the repository)
 *
 * Evidence labelling: a provider built with the built-in HTTPS transport stamps what it returns as PROVIDER_API. A provider built with an injected transport (tests) stamps FIXTURE,
 * and the rest of ARPE refuses FIXTURE evidence outside the test environment.
 */
const crypto = require('crypto');

const API = 'https://androidmanagement.googleapis.com/v1/';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidmanagement';
const ENTERPRISE = /^enterprises\/[A-Za-z0-9_-]{1,64}$/;
const DEVICE = /^enterprises\/[A-Za-z0-9_-]{1,64}\/devices\/[A-Za-z0-9_-]{1,128}$/;

function readConfig(env = process.env) {
  const enterprise = String(env.ARPE_AMAPI_ENTERPRISE || '');
  if (!ENTERPRISE.test(enterprise) || !env.ARPE_AMAPI_SERVICE_ACCOUNT_JSON) return null;
  try {
    const key = JSON.parse(env.ARPE_AMAPI_SERVICE_ACCOUNT_JSON);
    if (!key.client_email || !key.private_key) return null;
    return {enterprise, clientEmail: key.client_email, privateKey: key.private_key};
  } catch { return null; }
}

/** The built-in transport: HTTPS to Google only (fixed hosts), with a timeout. */
function httpsTransport(config) {
  let cached = null;
  const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  async function accessToken() {
    if (cached && cached.expires > Date.now() + 60000) return cached.value;
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({alg: 'RS256', typ: 'JWT'})}.${b64({iss: config.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3000})}`;
    const assertion = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), config.privateKey).toString('base64url')}`;
    const res = await fetch(TOKEN_URL, {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion})});
    if (!res.ok) throw new Error(`AMAPI_AUTH_${res.status}`);
    const body = await res.json();
    cached = {value: body.access_token, expires: Date.now() + Number(body.expires_in || 600) * 1000};
    return cached.value;
  }
  return {
    kind: 'PROVIDER_API',
    async request(method, path, body) {
      const res = await fetch(API + path, {method, signal: AbortSignal.timeout(10000), headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
      if (!res.ok) throw Object.assign(new Error(`AMAPI_HTTP_${res.status}`), {status: res.status});
      return res.json();
    },
  };
}

/**
 * Returns null when AMAPI is not configured. `transport` is for tests: `{request(method, path, body)}`; its evidence is stamped FIXTURE.
 */
function createGoogleProvider({env = process.env, transport = null} = {}) {
  const config = readConfig(env) || (transport ? {enterprise: String(env.ARPE_AMAPI_ENTERPRISE || 'enterprises/test')} : null);
  if (!config) return null;
  const http = transport ? {kind: 'FIXTURE', request: transport.request} : httpsTransport(config);
  return {
    source: 'AMAPI',
    enterprise: config.enterprise,
    evidenceSource: http.kind,
    ownsResource: (name) => DEVICE.test(String(name)) && String(name).startsWith(`${config.enterprise}/devices/`),
    /** Independent read of the device resource from Google. */
    async fetchDevice(name) {
      if (!DEVICE.test(String(name)) || !String(name).startsWith(`${config.enterprise}/devices/`)) throw Object.assign(new Error('PROVIDER_RESOURCE_NOT_IN_ENTERPRISE'), {status: 400});
      return http.request('GET', name);
    },
    /**
     * A one-time token for fully managed provisioning with personal use disallowed. `additionalData` is the server's binding id, echoed back by Google as enrollmentTokenData.
     * The token value is returned to the caller once and never stored by ARPE.
     */
    async createEnrollmentToken({bindingId, policyName, seconds = 900}) {
      const token = await http.request('POST', `${config.enterprise}/enrollmentTokens`, {policyName, duration: `${seconds}s`, oneTimeOnly: true, allowPersonalUsage: 'PERSONAL_USAGE_DISALLOWED', additionalData: String(bindingId)});
      return {value: token.value, name: token.name, expirationTimestamp: token.expirationTimestamp};
    },
  };
}

module.exports = {createGoogleProvider, readConfig, DEVICE};

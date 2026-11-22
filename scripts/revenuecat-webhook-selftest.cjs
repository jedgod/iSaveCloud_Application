#!/usr/bin/env node
'use strict';
/**
 * Verifies a deployed or local RevenueCat webhook endpoint from the outside, using ONLY harmless `TEST` events (the server
 * acknowledges them without touching entitlements). Secrets come from the environment and are never printed.
 *
 *   REVENUECAT_WEBHOOK_AUTH_TOKEN=... REVENUECAT_WEBHOOK_HMAC_SECRET=... \
 *     node scripts/revenuecat-webhook-selftest.cjs --url https://api.example.com/api/billing/revenuecat/webhook [--environment PRODUCTION|SANDBOX]
 *
 * --environment is the environment the endpoint is configured to accept (default PRODUCTION). Exit code 1 if any expectation fails.
 */
const crypto = require('node:crypto');

const args = process.argv.slice(2);
const option = name => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = option('url');
const environment = String(option('environment') || 'PRODUCTION').toUpperCase();
const auth = process.env.REVENUECAT_WEBHOOK_AUTH_TOKEN;
const hmac = process.env.REVENUECAT_WEBHOOK_HMAC_SECRET;

if (!url || !/^https?:\/\//.test(url) || !auth || !hmac) {
  console.error('Usage: set REVENUECAT_WEBHOOK_AUTH_TOKEN and REVENUECAT_WEBHOOK_HMAC_SECRET, then pass --url <webhook url>.');
  process.exit(2);
}
if (/^http:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) {
  console.error('Refusing to send credentials over plain HTTP to a non-local host.');
  process.exit(2);
}

const otherEnvironment = environment === 'PRODUCTION' ? 'SANDBOX' : 'PRODUCTION';
const nowSeconds = () => Math.floor(Date.now() / 1000);
const eventBody = (id, env) => JSON.stringify({event: {id, type: 'TEST', app_user_id: 'selftest', environment: env}});
const signature = (body, {t = nowSeconds(), secret = hmac} = {}) =>
  `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex')}`;
const uid = () => `selftest_${crypto.randomBytes(6).toString('hex')}`;

async function send(body, headers) {
  try {
    const response = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body});
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return {status: response.status, json};
  } catch (error) {
    return {status: 0, json: null, error: error.code || error.name};
  }
}

(async () => {
  const good = eventBody(uid(), environment);
  const tampered = eventBody(uid(), environment);
  const checks = [
    ['valid auth + valid signature -> accepted', await send(good, {Authorization: `Bearer ${auth}`, 'X-RevenueCat-Webhook-Signature': signature(good)}), r => r.status === 200 && r.json?.ok === true],
    ['no Authorization header -> 401', await send(good, {'X-RevenueCat-Webhook-Signature': signature(good)}), r => r.status === 401],
    ['no signature header -> 401', await send(good, {Authorization: `Bearer ${auth}`}), r => r.status === 401],
    ['signature from a different secret -> 401', await send(good, {Authorization: `Bearer ${auth}`, 'X-RevenueCat-Webhook-Signature': signature(good, {secret: 'not-the-secret'})}), r => r.status === 401],
    ['stale timestamp (replayed delivery) -> 401', await send(good, {Authorization: `Bearer ${auth}`, 'X-RevenueCat-Webhook-Signature': signature(good, {t: nowSeconds() - 3600})}), r => r.status === 401],
    ['body changed after signing -> 401', await send(tampered, {Authorization: `Bearer ${auth}`, 'X-RevenueCat-Webhook-Signature': signature(good)}), r => r.status === 401],
  ];
  const crossBody = eventBody(uid(), otherEnvironment);
  checks.push([
    `${otherEnvironment} event, correctly signed -> acknowledged but ignored`,
    await send(crossBody, {Authorization: `Bearer ${auth}`, 'X-RevenueCat-Webhook-Signature': signature(crossBody)}),
    r => r.status === 200 && r.json?.status === 'ignored_environment',
  ]);

  let failed = 0;
  for (const [name, result, ok] of checks) {
    const pass = ok(result);
    if (!pass) failed += 1;
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  (HTTP ${result.status}${result.error ? ` ${result.error}` : ''})`);
  }
  console.log(failed ? `\n${failed} check(s) failed. Do not enable this webhook until they pass.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
})();

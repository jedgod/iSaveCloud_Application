'use strict';
const fs = require('fs');

/**
 * Minimal client for the MDM user API (the same endpoints the dashboard uses). The access token comes from CERT_ACCESS_TOKEN or a file that is re-read
 * on every call, so an operator can paste a fresh token during a long run (platform access tokens live about 15 minutes). A 403 STEP_UP_REQUIRED
 * pauses for the operator to confirm their identity in the app, then retries once.
 */
function tokenSource(env = process.env) {
  return () => {
    const fromFile = env.CERT_TOKEN_FILE && fs.existsSync(env.CERT_TOKEN_FILE) ? fs.readFileSync(env.CERT_TOKEN_FILE, 'utf8').trim() : '';
    return fromFile || env.CERT_ACCESS_TOKEN || '';
  };
}

function createClient({baseUrl, getToken, onStepUp, onNewToken, fetchImpl = fetch, extraHeaders = {}}) {
  const root = baseUrl.replace(/\/$/, '');
  async function call(method, path, body, headers = {}, attempt = 0) {
    const token = getToken();
    if (!token) throw new Error('No access token: set CERT_ACCESS_TOKEN (or CERT_TOKEN_FILE).');
    const response = await fetchImpl(`${root}/api/mdm/${path}`, {
      method, headers: {'content-type': 'application/json', authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`, ...extraHeaders, ...headers},
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && attempt === 0 && onNewToken) {
      await onNewToken();
      return call(method, path, body, headers, attempt + 1);
    }
    if (response.status === 403 && data?.code === 'STEP_UP_REQUIRED' && attempt === 0 && onStepUp) {
      await onStepUp();
      return call(method, path, body, headers, attempt + 1);
    }
    return {status: response.status, ok: response.ok, body: data};
  }
  return {
    get: (path, headers) => call('GET', path, undefined, headers),
    post: (path, body, headers) => call('POST', path, body ?? {}, headers),
  };
}

async function waitFor(check, {timeoutMs, intervalMs = 2000, describe = 'condition', sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const end = Date.now() + timeoutMs;
  let last;
  for (;;) {
    last = await check();
    if (last && last.done) return {ok: true, value: last.value, last};
    if (Date.now() >= end) return {ok: false, last, error: `timed out waiting for ${describe}`};
    await sleep(intervalMs);
  }
}

module.exports = {tokenSource, createClient, waitFor};

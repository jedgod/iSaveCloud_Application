const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {pool} = require('../db');

/**
 * Wake-up pushes through Firebase Cloud Messaging (HTTP v1). The message carries NO user data: it is a data-only, high-priority "check in" signal. The phone reacts by asking the
 * API for its pending commands over its own authenticated connection, so a forged or replayed push can at most make the phone ask; it can never make it do anything.
 *
 * Configure with FIREBASE_SERVICE_ACCOUNT_PATH (a path to the service-account JSON, kept out of git) or FIREBASE_SERVICE_ACCOUNT_JSON. Without either, pushing is simply off and the
 * phone still picks commands up whenever the app is open.
 */
let account; // undefined = not loaded, null = not configured
let tokenCache = {value: null, expiresAt: 0};
let fetchImpl = (...args) => fetch(...args);
let schemaPromise;

function loadAccount() {
  if (account !== undefined) return account;
  try {
    const inline = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    const file = String(process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '').trim();
    const raw = inline || (file ? fs.readFileSync(path.resolve(process.cwd(), file), 'utf8') : '');
    const parsed = raw ? JSON.parse(raw) : null;
    account = parsed && parsed.client_email && parsed.private_key && parsed.project_id ? parsed : null;
  } catch {
    account = null;
  }
  return account;
}

const enabled = () => loadAccount() !== null;

async function ensureSchema() {
  schemaPromise = schemaPromise || pool.query(`CREATE TABLE IF NOT EXISTS device_push_tokens (
    device_id TEXT NOT NULL, user_id TEXT NOT NULL, token TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'android',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_wake_at TIMESTAMPTZ, PRIMARY KEY (device_id, token))`).then(() => pool.query('CREATE INDEX IF NOT EXISTS idx_device_push_tokens_token ON device_push_tokens(token)'));
  return schemaPromise;
}

async function accessToken() {
  if (tokenCache.value && tokenCache.expiresAt - 60_000 > Date.now()) return tokenCache.value;
  const key = loadAccount();
  const now = Math.floor(Date.now() / 1000);
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${b64({alg: 'RS256', typ: 'JWT'})}.${b64({iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600})}`;
  const assertion = `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input), key.private_key).toString('base64url')}`;
  const response = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion}).toString(),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error(`Google sign-in for push failed (${response.status}).`);
  tokenCache = {value: body.access_token, expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000};
  return tokenCache.value;
}

/** Sends one wake-up. Returns {ok} or {ok:false, invalid:true} when Firebase says the token is no longer valid (app uninstalled / token rotated). */
async function sendWake(token, reason) {
  const key = loadAccount();
  const response = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(key.project_id)}/messages:send`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({message: {token, data: {type: 'WAKE', reason: String(reason || 'BACKUP').slice(0, 40)}, android: {priority: 'HIGH', ttl: '3600s'}}}),
  });
  if (response.ok) return {ok: true};
  const body = await response.json().catch(() => ({}));
  const status = String(body?.error?.status || '');
  return {ok: false, invalid: response.status === 404 || status === 'NOT_FOUND' || status === 'UNREGISTERED' || status === 'INVALID_ARGUMENT', status: response.status};
}

/** Records (or moves) the push token for a device. One current token per device; a token belongs to exactly one device. */
async function registerToken({userId, deviceId, token, platform = 'android'}) {
  await ensureSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM device_push_tokens WHERE token=$1 OR device_id=$2', [token, deviceId]);
    await client.query('INSERT INTO device_push_tokens(device_id,user_id,token,platform) VALUES($1,$2,$3,$4)', [deviceId, userId, token, String(platform).slice(0, 20)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/**
 * Sends a wake-up to every token of the device and says what happened, for callers that retry (the R7 wake-up outbox):
 *   {configured:false}                          pushing is off on this deployment
 *   {configured:true, tokens, sent, transient}  transient = a send failed for a reason worth retrying (network, 429, 5xx, Google sign-in)
 * Tokens Firebase reports gone are deleted. Never logs or returns a token.
 */
async function wakeDeviceResult(userId, deviceId, reason = 'BACKUP') {
  if (!enabled()) return {configured: false, tokens: 0, sent: 0, transient: false};
  await ensureSchema();
  const rows = (await pool.query('SELECT token FROM device_push_tokens WHERE device_id=$1 AND user_id=$2', [deviceId, userId])).rows;
  let sent = 0; let transient = false;
  for (const row of rows) {
    let result;
    try { result = await sendWake(row.token, reason); } catch (error) { transient = true; console.warn(`[push] wake-up failed: ${error.message}`); continue; }
    if (result.ok) { sent += 1; await pool.query('UPDATE device_push_tokens SET last_wake_at=NOW() WHERE device_id=$1 AND token=$2', [deviceId, row.token]); }
    else if (result.invalid) await pool.query('DELETE FROM device_push_tokens WHERE device_id=$1 AND token=$2', [deviceId, row.token]);
    else { transient = transient || result.status === 429 || result.status >= 500; console.warn(`[push] wake-up not delivered (HTTP ${result.status})`); }
  }
  return {configured: true, tokens: rows.length, sent, transient};
}

/** Wakes a device so it checks in. Best effort: it never throws, so a push problem can never fail the backup request that triggered it. Returns how many pushes were accepted. */
async function wakeDevice(userId, deviceId, reason = 'BACKUP') {
  try {
    return (await wakeDeviceResult(userId, deviceId, reason)).sent;
  } catch (error) {
    console.warn(`[push] wake-up failed: ${error.message}`);
    return 0;
  }
}

module.exports = {enabled, registerToken, wakeDevice, wakeDeviceResult, ensureSchema, _setFetch: (fn) => { fetchImpl = fn; tokenCache = {value: null, expiresAt: 0}; }, _reset: () => { account = undefined; tokenCache = {value: null, expiresAt: 0}; schemaPromise = undefined; }};

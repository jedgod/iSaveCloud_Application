'use strict';
const crypto = require('crypto');
const {ensureOnce} = require('../lib/schema-once');
const keyFor = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
async function ensure(pool) {
  await ensureOnce('login-attempt-signals-v1', client => client.query(`CREATE TABLE IF NOT EXISTS auth_login_failures (account_key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, window_start TIMESTAMPTZ NOT NULL DEFAULT NOW())`), pool);
}
async function recordFailure(pool, email) {
  await ensure(pool);
  await pool.query(`INSERT INTO auth_login_failures(account_key,failures) VALUES($1,1) ON CONFLICT(account_key) DO UPDATE SET failures=CASE WHEN auth_login_failures.window_start<NOW()-INTERVAL '15 minutes' THEN 1 ELSE LEAST(auth_login_failures.failures+1,1000) END, window_start=CASE WHEN auth_login_failures.window_start<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE auth_login_failures.window_start END`, [keyFor(email)]);
}
async function loginContext(pool, req, email) {
  await ensure(pool);
  const failures = await pool.query(`SELECT failures FROM auth_login_failures WHERE account_key=$1 AND window_start>NOW()-INTERVAL '15 minutes'`, [keyFor(email)]);
  // Country is accepted only from an explicitly trusted ingress, never from a bare client header.
  const proxyKey = process.env.AUTH_CONTEXT_PROXY_SECRET;
  const proof = String(req.get('x-auth-context-proof') || '');
  const timestamp = String(req.get('x-auth-context-time') || '');
  const ip = String(req.get('x-auth-client-ip') || '');
  const country = String(req.get('x-auth-client-country') || '').toUpperCase();
  const canonical = JSON.stringify({email, ip, country, timestamp});
  const expected = proxyKey ? crypto.createHmac('sha256', proxyKey).update(canonical).digest('hex') : '';
  const a = Buffer.from(proof, 'hex'), b = Buffer.from(expected, 'hex');
  const trusted = Boolean(proxyKey && Number.isFinite(Number(timestamp)) && Math.abs(Date.now() - Number(timestamp)) <= 60000 && a.length && a.length === b.length && crypto.timingSafeEqual(a, b));
  return {failedAttempts: Number(failures.rows[0]?.failures || 0), ipAddress: trusted && ip ? ip : req.ip,
    countryCode: trusted && /^[A-Z]{2}$/.test(country) ? country : null};
}
module.exports = {recordFailure, loginContext};

'use strict';
// Risk-based step-up for sensitive account actions, wired to the real session store (fail closed).
//  - every action must be registered here; an unknown action name is a programming error and is denied
//  - verdict deny: session missing/revoked or flagged for refresh-token reuse
//  - verdict step_up: the action is always-step-up, or the live request differs from the session's origin (IP / user agent)
//    or the session is old; changed-context requests need a FRESH step-up (default 60 s) instead of the normal window
//  - the step-up proof is the same account-aware policy as requireRecentAuthentication (MFA accounts need MFA, not a password)
const {pool} = require('../db');
const crypto = require('crypto');
const {hasRecentStepUp, STEP_UP_MAX_AGE_SECONDS} = require('../lib/recent-auth');
const {createRiskStepUp} = require('./risk-step-up');

const ACTIONS = Object.freeze({
  'account.delete': {alwaysStepUp: true},
  'account.export': {alwaysStepUp: true},
  'account.deletion.request': {alwaysStepUp: true},
  'account.sessions.revoke-others': {alwaysStepUp: true},
  'account.location-history.erase': {alwaysStepUp: true},
});

const STRICT_MAX_AGE_SECONDS = () => Math.max(1, Number(process.env.RISK_STRICT_STEP_UP_SECONDS || 60));
const SESSION_MAX_AGE_HOURS = () => Math.max(1, Number(process.env.RISK_SESSION_MAX_AGE_HOURS || 12));

async function assess({userId, sessionId, action, ip, userAgent}) {
  const policy = ACTIONS[action];
  if (!policy) return {verdict: 'deny'};
  const result = await pool.query(
    `SELECT ip_address, user_agent, created_at, revoked_at, reuse_detected_at, expires_at
       FROM auth_sessions WHERE id = $1 AND "userId" = $2`,
    [sessionId, userId]
  );
  const session = result.rows[0];
  if (!session || session.revoked_at || session.reuse_detected_at || new Date(session.expires_at) <= new Date()) return {verdict: 'deny'};

  const signals = [];
  if (session.ip_address && ip && session.ip_address !== ip) signals.push('ip_changed');
  if (session.user_agent && userAgent !== undefined && String(session.user_agent) !== String(userAgent || '')) signals.push('user_agent_changed');
  if (Date.now() - new Date(session.created_at).getTime() > SESSION_MAX_AGE_HOURS() * 3600 * 1000) signals.push('old_session');

  if (signals.length) return {verdict: 'step_up', signals, maxAgeMs: STRICT_MAX_AGE_SECONDS() * 1000};
  return {verdict: policy.alwaysStepUp ? 'step_up' : 'allow', signals};
}

const factory = createRiskStepUp({
  assess: ctx => assess(ctx),
  verifyStepUp: ({userId, sessionId, maxAgeMs}) => hasRecentStepUp(userId, sessionId, Math.ceil(maxAgeMs / 1000)),
  // Fail closed: if the authorization cannot be audited the action does not run (risk-step-up maps the throw to 503).
  // (mfaStore.writeAuditEvent swallows errors, so write directly.)
  audit: ({userId, action, verdict}) =>
    pool.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1, $2, NULL, 'SENSITIVE_ACTION_AUTHORIZED', 'INFO', $3::jsonb)`,
      [crypto.randomUUID(), String(userId), JSON.stringify({action, verdict})]
    ),
  maxAgeMs: STEP_UP_MAX_AGE_SECONDS * 1000,
});

/** Express middleware factory: requireAuth must run first. */
function requireSensitiveAction(action) {
  if (!ACTIONS[action]) throw new Error(`Unregistered sensitive action: ${action}`);
  return factory(action);
}

module.exports = {requireSensitiveAction, assess, ACTIONS};

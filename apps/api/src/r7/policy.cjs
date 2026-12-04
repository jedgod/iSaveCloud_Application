'use strict';
// Pure authorization policy for owner-issued device commands. No I/O, so every rule is unit-testable.
// ANDROID_DEVICE_OWNER_LOCK is iSaveCloud's own Android agent locking as Device Owner (r7/android-lock.cjs adds the server-side eligibility checks).
const ACTIONS = new Set(['REQUEST_LOCATION', 'ENABLE_LOST_MODE', 'STOP_LOST_MODE', 'LOCK_DEVICE', 'ANDROID_DEVICE_OWNER_LOCK']);
const HARDENING_ACTIONS = new Set(['SET_THEFT_HARDENING']); // not queue commands: applied through the hardening policy, never through r7.commands
const SENSITIVE = new Set(['LOCK_DEVICE', 'ANDROID_DEVICE_OWNER_LOCK', 'ENABLE_LOST_MODE', 'STOP_LOST_MODE', 'SET_THEFT_HARDENING']);
const ATTESTATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STEP_UP_MAX_AGE_MS = 5 * 60 * 1000;
const HIGH_RISK = 80;
// Timestamps written by the database (attested_at, last_verified_at, the MFA time) are compared with this process's clock. The two clocks are never exactly
// equal: on one machine a value the database wrote a moment ago is often 1 ms "in the future" for Node, and on separate hosts the difference can be larger.
// A timestamp from the future is still refused, but only beyond this tolerance, so ordinary clock difference cannot deny a legitimate owner.
const CLOCK_SKEW_MS = 5000;

/**
 * device.last_verified_at is refreshed whenever the device proves possession of its hardware-attested key (a valid signed
 * request), so trust stays fresh while the device is in use and goes stale when it falls silent. attested_at is the fallback.
 */
function evaluate(args) { return evaluateWith(ACTIONS, args); }
function evaluateHardening(args) { return evaluateWith(HARDENING_ACTIONS, args); }

function evaluateWith(allowedActions, { actor, device, action, stepUp, disputed = false, now = Date.now() }) {
  if (!actor?.id || !device || device.owner_id !== actor.id) return { allow: false, code: 'OWNER_REQUIRED' };
  if (actor.suspended || actor.deleted) return { allow: false, code: 'ACCOUNT_RESTRICTED' };
  if (!allowedActions.has(action)) return { allow: false, code: 'ACTION_UNSUPPORTED' };
  if (disputed) return { allow: false, code: 'OWNERSHIP_DISPUTED' };
  if (device.state !== 'verified' || !device.r6_key_id) return { allow: false, code: 'ATTESTATION_REQUIRED' };
  const fresh = device.last_verified_at || device.attested_at;
  const freshTime = new Date(fresh).getTime();
  if (!device.attested_at || !fresh || !Number.isFinite(freshTime) || freshTime > now + CLOCK_SKEW_MS || now - freshTime > ATTESTATION_MAX_AGE_MS) return { allow: false, code: 'ATTESTATION_STALE' };
  if (SENSITIVE.has(action)) {
    const verifiedTime = new Date(stepUp?.verifiedAt || 0).getTime();
    if (!stepUp?.verifiedAt || !Number.isFinite(verifiedTime) || verifiedTime > now + CLOCK_SKEW_MS || now - verifiedTime > STEP_UP_MAX_AGE_MS || stepUp.method !== 'mfa') return { allow: false, code: 'MFA_STEP_UP_REQUIRED' };
  }
  if (actor.currentDeviceId && actor.currentDeviceId === device.device_id && ['LOCK_DEVICE', 'ANDROID_DEVICE_OWNER_LOCK', 'ENABLE_LOST_MODE'].includes(action)) return { allow: false, code: 'SAME_DEVICE_RESTRICTED' };
  if (device.risk_score >= HIGH_RISK && action !== 'REQUEST_LOCATION') return { allow: false, code: 'HIGH_RISK_REVIEW' };
  return { allow: true, code: 'ALLOW' };
}

module.exports = { CLOCK_SKEW_MS, evaluate, evaluateHardening, ACTIONS, SENSITIVE, HIGH_RISK };

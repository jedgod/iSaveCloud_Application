'use strict';
/**
 * Lost Mode policy decision (policy sections 3, 4, 5, 10). Pure: every input is gathered by service.cjs from the
 * server's own records, so the same rules apply to phone, tablet, laptop, desktop and web callers.
 *
 * Outcomes:
 *   BLOCKED                 hard refusals: no owner, not the owner, same physical device, suspended plan, disputed
 *                           ownership, untracked device, platform cannot do it. No extra verification can lift these.
 *   REQUIRES_VERIFICATION   something more is needed (MFA step-up, explicit confirmation, a theft reason when the
 *                           devices are close or location is unreliable). `requirements` lists exactly what.
 *   APPROVED                every check passed. Activation re-evaluates on the server at dispatch time anyway.
 *
 * `userReasons` are safe to show; `reasons` are the full internal codes for the audit record. Fraud signals
 * (which identity signal matched, the risk score) stay out of userReasons.
 */

const THEFT_REASON_MIN = 3;
const THEFT_REASON_MAX = 500;

// Hard refusal codes → what the user may be told (policy 10: a safe reason, no detection details).
const SAFE_MESSAGES = {
  AUTHENTICATION_REQUIRED: 'Sign in to continue.',
  ACCOUNT_RESTRICTED: 'This account cannot issue device commands.',
  TARGET_NOT_FOUND: 'Device not found.',
  NOT_AUTHORIZED_FOR_TARGET: 'You are not authorized to manage this device.',
  INITIATOR_DEVICE_REQUIRED: 'Lost Mode must be started from another device registered to your account.',
  INITIATOR_DEVICE_NOT_AUTHORIZED: 'Lost Mode must be started from another device registered to your account.',
  SAME_PHYSICAL_DEVICE: 'A device cannot put itself into Lost Mode. Use another device you own.',
  SUBSCRIPTION_SUSPENDED: 'Your plan is not active, so Lost Mode is unavailable. Upgrade to restore it.',
  DEVICE_OUTSIDE_PLAN_LIMIT: 'This device is beyond your plan\'s device-tracking limit.',
  OWNERSHIP_DISPUTED: 'Ownership of this device is under review.',
  LOST_MODE_UNSUPPORTED_ON_TARGET: 'This device cannot receive Lost Mode with its current platform and enrollment.',
};

function theftReasonValid(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  return value.length >= THEFT_REASON_MIN && value.length <= THEFT_REASON_MAX;
}

/**
 * @param {object} input
 * @param {{id:string, suspended?:boolean, deleted?:boolean}|null} input.actor
 * @param {{deviceId:string, ownerId:string|null}|null} input.target
 * @param {{deviceId:string, ownerId:string|null}|null} input.initiator  null when the caller named no device
 * @param {{same:boolean, sharedSignals:string[]}} input.physical       from physical-identity samePhysicalDevice
 * @param {{suspended:boolean, suspensionReason:string|null}} input.entitlement from entitlements.cjs
 * @param {boolean} input.targetTracked   the target is within the plan's device-tracking limit
 * @param {boolean} input.disputed
 * @param {{supported:boolean, provider:string|null}} input.capability
 * @param {{status:string, passed:boolean}} input.proximity            from proximity.cjs
 * @param {{recent:boolean}} input.stepUp                               server-verified MFA step-up within 5 minutes
 * @param {{confirmed?:boolean, theftReason?:string}} [input.confirmation]
 * @param {{elevated:boolean}} [input.risk]                             advanced risk assessment (Pro/Enterprise)
 */
function evaluateLostMode(input) {
  const {actor, target, initiator, physical, entitlement, targetTracked, disputed, capability, proximity, stepUp} = input;
  const confirmation = input.confirmation || {};
  const checks = {};
  const blocked = (code) => decision('BLOCKED', [code], [], checks);

  if (!actor?.id) return blocked('AUTHENTICATION_REQUIRED');
  if (actor.suspended || actor.deleted) return blocked('ACCOUNT_RESTRICTED');
  if (!target) return blocked('TARGET_NOT_FOUND');
  // Account scope: the target must belong to this account. Organization-scoped management has no data model yet,
  // so it is denied by default rather than guessed (Desktop access is never global administrator access).
  checks.ownership = target.ownerId != null && String(target.ownerId) === String(actor.id);
  if (!checks.ownership) return blocked('NOT_AUTHORIZED_FOR_TARGET');
  if (!initiator) return blocked('INITIATOR_DEVICE_REQUIRED');
  checks.initiatorRegistered = initiator.ownerId != null && String(initiator.ownerId) === String(actor.id);
  if (!checks.initiatorRegistered) return blocked('INITIATOR_DEVICE_NOT_AUTHORIZED');
  checks.differentPhysicalDevice = !physical?.same && String(initiator.deviceId) !== String(target.deviceId);
  if (!checks.differentPhysicalDevice) return blocked('SAME_PHYSICAL_DEVICE');
  checks.entitlementActive = !entitlement?.suspended;
  if (!checks.entitlementActive) return blocked('SUBSCRIPTION_SUSPENDED');
  checks.withinDeviceLimit = Boolean(targetTracked);
  if (!checks.withinDeviceLimit) return blocked('DEVICE_OUTSIDE_PLAN_LIMIT');
  checks.ownershipUndisputed = !disputed;
  if (disputed) return blocked('OWNERSHIP_DISPUTED');
  checks.platformSupported = Boolean(capability?.supported);
  if (!checks.platformSupported) return blocked('LOST_MODE_UNSUPPORTED_ON_TARGET');

  const reasons = [];
  const requirements = [];
  checks.proximity = proximity?.status || 'LOCATION_UNRELIABLE';
  checks.stepUp = Boolean(stepUp?.recent);
  checks.confirmed = confirmation.confirmed === true;
  checks.theftReason = theftReasonValid(confirmation.theftReason);
  checks.riskElevated = Boolean(input.risk?.elevated);

  if (!checks.stepUp) {
    reasons.push('MFA_STEP_UP_REQUIRED');
    requirements.push('MFA_STEP_UP');
  }
  // Explicit confirmation before dispatching is required every time (policy 5, step 7).
  if (!checks.confirmed) {
    reasons.push('OWNER_CONFIRMATION_REQUIRED');
    requirements.push('EXPLICIT_CONFIRMATION');
  }
  // Close by, uncertain or unreliable location — or an elevated risk signal — needs the stronger route: step-up,
  // explicit confirmation AND a theft reason. A legitimate nearby theft is therefore never automatically refused.
  if (!proximity?.passed || checks.riskElevated) {
    for (const reason of proximity?.passed ? [] : proximity?.reasons || ['LOCATION_UNRELIABLE']) reasons.push(reason);
    if (checks.riskElevated) reasons.push('RISK_REVIEW_STEP_UP');
    if (!checks.theftReason) {
      reasons.push('THEFT_REASON_REQUIRED');
      requirements.push('THEFT_REASON');
    }
  }
  if (requirements.length) return decision('REQUIRES_VERIFICATION', reasons, requirements, checks);
  return decision('APPROVED', reasons, [], checks);
}

function decision(outcome, reasons, requirements, checks) {
  const userReasons =
    outcome === 'BLOCKED'
      ? reasons.map((code) => ({code, message: SAFE_MESSAGES[code] || 'Lost Mode is not available for this device.'}))
      : requirements.map((code) => ({code, message: REQUIREMENT_MESSAGES[code]}));
  return {decision: outcome, reasons, requirements, userReasons, checks: {...checks}};
}

const REQUIREMENT_MESSAGES = {
  MFA_STEP_UP: 'Verify with your authenticator app (within the last 5 minutes).',
  EXPLICIT_CONFIRMATION: 'Confirm that you want to put this device into Lost Mode.',
  THEFT_REASON: 'Describe what happened to the device. This is needed when it is nearby or its location cannot be confirmed.',
};

module.exports = {SAFE_MESSAGES, THEFT_REASON_MAX, THEFT_REASON_MIN, evaluateLostMode, theftReasonValid};

'use strict';
/**
 * Lost Mode security overlay on the subscription plans (policy 4.1 and 7.2). Pure.
 * It adds proximity and management entitlements; it never changes storage, case, backup or support quantities
 * (those live in src/billing/plan-limits.js). Same-device prevention and ownership/audit checks are NOT
 * entitlements: they apply on every plan and cannot be switched off.
 */

const {limitsFor, normalizePlanId} = require('../billing/plan-limits');
const {DEFAULT_THRESHOLD_MILES, MAX_CONFIGURABLE_THRESHOLD_MILES} = require('./proximity.cjs');

const OVERLAY = Object.freeze({
  free: {desktopManagement: 'trial', riskAssessment: 'none', proximityConfigurable: false, organizationPolicies: false},
  basic: {desktopManagement: 'standard', riskAssessment: 'standard', proximityConfigurable: false, organizationPolicies: false},
  pro: {desktopManagement: 'advanced', riskAssessment: 'advanced', proximityConfigurable: true, organizationPolicies: false},
  // Organization-wide scope needs the organization model, which does not exist yet: until it does, Enterprise is
  // scoped to the account like every other plan (see lost-mode/authorization in policy.cjs).
  enterprise: {desktopManagement: 'organization', riskAssessment: 'advanced', proximityConfigurable: true, organizationPolicies: true},
});

/**
 * @param {object} account
 * @param {string} account.planId
 * @param {boolean} account.servicesSuspended  trial expired without paid conversion (trial-access getTrialStatus)
 * @param {boolean} account.subscriptionInactive paid plan whose subscription is not active/trialing
 * @param {number|null} [account.configuredThresholdMiles] stored policy setting, honoured only where configurable
 */
function lostModeEntitlements({planId, servicesSuspended = false, subscriptionInactive = false, configuredThresholdMiles = null}) {
  const plan = normalizePlanId(planId);
  const overlay = OVERLAY[plan];
  const configured = Number(configuredThresholdMiles);
  const thresholdMiles =
    overlay.proximityConfigurable && Number.isFinite(configured)
      ? Math.min(MAX_CONFIGURABLE_THRESHOLD_MILES, Math.max(DEFAULT_THRESHOLD_MILES, configured))
      : DEFAULT_THRESHOLD_MILES;
  const suspended = Boolean(servicesSuspended || subscriptionInactive);
  return {
    planId: plan,
    suspended,
    suspensionReason: servicesSuspended ? 'TRIAL_EXPIRED' : subscriptionInactive ? 'SUBSCRIPTION_INACTIVE' : null,
    crossDeviceLostMode: !suspended,
    deviceTrackingLimit: limitsFor(plan).maxDevices,
    proximity: {
      thresholdMiles,
      defaultMiles: DEFAULT_THRESHOLD_MILES,
      configurable: overlay.proximityConfigurable,
      minMiles: DEFAULT_THRESHOLD_MILES,
      maxMiles: overlay.proximityConfigurable ? MAX_CONFIGURABLE_THRESHOLD_MILES : DEFAULT_THRESHOLD_MILES,
    },
    desktopManagement: overlay.desktopManagement,
    riskAssessment: overlay.riskAssessment,
    organizationPolicies: overlay.organizationPolicies,
    samePhysicalDevicePrevention: 'always',
    ownershipAndAuditChecks: 'always',
  };
}

/** Validates a requested proximity threshold for a plan. Never below the 5-mile default (that would weaken the policy). */
function validateThresholdSetting(planId, miles) {
  const plan = normalizePlanId(planId);
  if (!OVERLAY[plan].proximityConfigurable) return {ok: false, code: 'PROXIMITY_NOT_CONFIGURABLE_ON_PLAN'};
  const value = Number(miles);
  if (!Number.isFinite(value) || value < DEFAULT_THRESHOLD_MILES || value > MAX_CONFIGURABLE_THRESHOLD_MILES) {
    return {ok: false, code: 'PROXIMITY_THRESHOLD_OUT_OF_RANGE', minMiles: DEFAULT_THRESHOLD_MILES, maxMiles: MAX_CONFIGURABLE_THRESHOLD_MILES};
  }
  return {ok: true, miles: Math.round(value * 10) / 10};
}

module.exports = {OVERLAY, lostModeEntitlements, validateThresholdSetting};

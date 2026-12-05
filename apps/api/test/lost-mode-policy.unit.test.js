'use strict';
// Lost Mode policy decision, physical identity and plan entitlements (policy sections 3, 4, 7, 10, 11).
const {evaluateLostMode} = require('../src/lost-mode/policy.cjs');
const {samePhysicalDevice} = require('../src/lost-mode/physical-identity.cjs');
const {lostModeEntitlements, validateThresholdSetting} = require('../src/lost-mode/entitlements.cjs');
const {PLAN_LIMITS, limitsFor} = require('../src/billing/plan-limits');
const {DEFAULT_BILLING_PLANS} = require('../src/services/billing-catalog');

const OWNER = 'user-1';
const phoneA = {deviceId: 'phone-a', ownerId: OWNER, identifierHashes: ['IMEI:aaa'], installationId: 'inst-a', keyFingerprints: ['key-a']};
const phoneB = {deviceId: 'phone-b', ownerId: OWNER, identifierHashes: ['IMEI:bbb'], installationId: 'inst-b', keyFingerprints: ['key-b']};
const desktop = {deviceId: 'desktop-a', ownerId: OWNER, deviceFingerprint: 'fp-desktop'};

function input(overrides = {}) {
  const initiator = overrides.initiator === undefined ? desktop : overrides.initiator;
  const target = overrides.target === undefined ? phoneA : overrides.target;
  return {
    actor: {id: OWNER},
    initiator: initiator && {deviceId: initiator.deviceId, ownerId: initiator.ownerId},
    target: target && {deviceId: target.deviceId, ownerId: target.ownerId},
    physical: samePhysicalDevice(initiator, target),
    entitlement: lostModeEntitlements({planId: 'basic'}),
    targetTracked: true,
    disputed: false,
    capability: {supported: true, provider: 'android_device_owner_agent'},
    proximity: {status: 'PASSED', passed: true, reasons: []},
    stepUp: {recent: true},
    confirmation: {confirmed: true},
    ...overrides,
    ...(overrides.initiator !== undefined ? {initiator: overrides.initiator && {deviceId: overrides.initiator.deviceId, ownerId: overrides.initiator.ownerId}} : {}),
    ...(overrides.target !== undefined ? {target: overrides.target && {deviceId: overrides.target.deviceId, ownerId: overrides.target.ownerId}} : {}),
  };
}

describe('same physical device is always blocked', () => {
  test.each([
    ['same registration', phoneA, phoneA],
    ['duplicate registration sharing an IMEI hash', phoneA, {...phoneB, identifierHashes: ['IMEI:aaa']}],
    ['duplicate registration sharing only the installation id', phoneA, {...phoneB, installationId: 'inst-a'}],
    ['duplicate registration sharing only a hardware-backed key', phoneA, {...phoneB, keyFingerprints: ['key-a']}],
    ['desktop targeting itself through a second registration', desktop, {deviceId: 'desktop-a-2', ownerId: OWNER, deviceFingerprint: 'fp-desktop'}],
  ])('%s', (_name, initiator, target) => {
    for (const planId of ['free', 'basic', 'pro', 'enterprise']) {
      const result = evaluateLostMode(input({initiator, target, physical: samePhysicalDevice(initiator, target), entitlement: lostModeEntitlements({planId})}));
      expect(result.decision).toBe('BLOCKED');
      expect(result.reasons).toEqual(['SAME_PHYSICAL_DEVICE']);
    }
  });

  test('the user-facing reason does not reveal which identity signal matched', () => {
    const target = {...phoneB, identifierHashes: ['IMEI:aaa']};
    const result = evaluateLostMode(input({initiator: phoneA, target, physical: samePhysicalDevice(phoneA, target)}));
    expect(JSON.stringify(result.userReasons)).not.toMatch(/IMEI|ident|aaa/i);
    expect(samePhysicalDevice(phoneA, target).sharedSignals).toEqual(['ident']);
  });

  test('different devices share no signal', () => {
    expect(samePhysicalDevice(phoneA, phoneB)).toEqual({same: false, sharedSignals: []});
    expect(samePhysicalDevice(desktop, phoneA).same).toBe(false);
  });
});

describe('cross-device matrix', () => {
  test.each([
    ['Phone A -> Phone B', phoneA, phoneB],
    ['Tablet A -> Phone A', {deviceId: 'tablet-a', ownerId: OWNER}, phoneA],
    ['Laptop A -> Tablet A', {deviceId: 'laptop-a', ownerId: OWNER}, {deviceId: 'tablet-a', ownerId: OWNER}],
    ['Desktop A -> Phone A', desktop, phoneA],
  ])('%s is approved when every check passes', (_name, initiator, target) => {
    expect(evaluateLostMode(input({initiator, target, physical: samePhysicalDevice(initiator, target)})).decision).toBe('APPROVED');
  });
});

describe('ownership and authorization', () => {
  test('a desktop cannot manage a device outside the account', () => {
    const result = evaluateLostMode(input({target: {deviceId: 'phone-x', ownerId: 'someone-else'}}));
    expect(result).toMatchObject({decision: 'BLOCKED', reasons: ['NOT_AUTHORIZED_FOR_TARGET']});
  });
  test('organization-wide management is denied until an organization model grants it', () => {
    const result = evaluateLostMode(input({target: {deviceId: 'org-phone', ownerId: 'org-colleague'}, entitlement: lostModeEntitlements({planId: 'enterprise'})}));
    expect(result.decision).toBe('BLOCKED');
  });
  test('the initiating device must be registered to the same account', () => {
    expect(evaluateLostMode(input({initiator: null})).reasons).toEqual(['INITIATOR_DEVICE_REQUIRED']);
    expect(evaluateLostMode(input({initiator: {deviceId: 'stranger', ownerId: 'other'}})).reasons).toEqual(['INITIATOR_DEVICE_NOT_AUTHORIZED']);
  });
  test('unauthenticated or restricted actors are blocked first', () => {
    expect(evaluateLostMode(input({actor: null})).reasons).toEqual(['AUTHENTICATION_REQUIRED']);
    expect(evaluateLostMode(input({actor: {id: OWNER, suspended: true}})).reasons).toEqual(['ACCOUNT_RESTRICTED']);
  });
  test('disputed ownership, an untracked device and an unsupported platform are hard refusals', () => {
    expect(evaluateLostMode(input({disputed: true})).reasons).toEqual(['OWNERSHIP_DISPUTED']);
    expect(evaluateLostMode(input({targetTracked: false})).reasons).toEqual(['DEVICE_OUTSIDE_PLAN_LIMIT']);
    expect(evaluateLostMode(input({capability: {supported: false}})).reasons).toEqual(['LOST_MODE_UNSUPPORTED_ON_TARGET']);
  });
});

describe('proximity and step-up', () => {
  const near = {status: 'WITHIN_THRESHOLD', passed: false, reasons: ['DEVICES_WITHIN_PROXIMITY_THRESHOLD']};

  test('within 5 miles requires step-up, confirmation and a theft reason; it is not refused', () => {
    const result = evaluateLostMode(input({proximity: near, stepUp: {recent: false}, confirmation: {}}));
    expect(result.decision).toBe('REQUIRES_VERIFICATION');
    expect(result.requirements).toEqual(['MFA_STEP_UP', 'EXPLICIT_CONFIRMATION', 'THEFT_REASON']);
  });

  test('within 5 miles is approved once the owner verifies, confirms and explains the theft', () => {
    const result = evaluateLostMode(input({proximity: near, confirmation: {confirmed: true, theftReason: 'Taken from my table at the cafe'}}));
    expect(result.decision).toBe('APPROVED');
  });

  test('just above 5 miles does not bypass MFA or confirmation', () => {
    const result = evaluateLostMode(input({stepUp: {recent: false}, confirmation: {}}));
    expect(result.decision).toBe('REQUIRES_VERIFICATION');
    expect(result.requirements).toEqual(['MFA_STEP_UP', 'EXPLICIT_CONFIRMATION']);
  });

  test('just above 5 miles does not bypass ownership or entitlement checks', () => {
    expect(evaluateLostMode(input({target: {deviceId: 'x', ownerId: 'other'}})).decision).toBe('BLOCKED');
    expect(evaluateLostMode(input({entitlement: lostModeEntitlements({planId: 'free', servicesSuspended: true})})).decision).toBe('BLOCKED');
  });

  test('uncertain or unreliable location takes the stronger verification route', () => {
    for (const proximity of [
      {status: 'UNCERTAIN', passed: false, reasons: ['LOCATION_UNCERTAINTY_OVERLAPS_THRESHOLD']},
      {status: 'LOCATION_UNRELIABLE', passed: false, reasons: ['INITIATOR_LOCATION_IP_ONLY']},
    ]) {
      const result = evaluateLostMode(input({proximity}));
      expect(result.decision).toBe('REQUIRES_VERIFICATION');
      expect(result.requirements).toEqual(['THEFT_REASON']);
      expect(result.reasons).toContain(proximity.reasons[0]);
    }
  });

  test('an elevated risk signal also needs a theft reason, even far away', () => {
    expect(evaluateLostMode(input({risk: {elevated: true}})).requirements).toEqual(['THEFT_REASON']);
  });

  test('a one-character or oversized theft reason does not count', () => {
    expect(evaluateLostMode(input({proximity: near, confirmation: {confirmed: true, theftReason: 'x'}})).decision).toBe('REQUIRES_VERIFICATION');
    expect(evaluateLostMode(input({proximity: near, confirmation: {confirmed: true, theftReason: 'y'.repeat(501)}})).decision).toBe('REQUIRES_VERIFICATION');
  });

  test('a client-supplied "authorized" flag changes nothing', () => {
    const result = evaluateLostMode({...input({stepUp: {recent: false}}), authorized: true, decision: 'APPROVED'});
    expect(result.decision).toBe('REQUIRES_VERIFICATION');
  });
});

describe('plan entitlements', () => {
  test('section 2 limits: Free 1/1/0.5 GB, Basic 2/2, Pro 3/3, Enterprise unlimited; prices unchanged', () => {
    expect(PLAN_LIMITS.free).toMatchObject({maxDevices: 1, recoveryCases: 1, storageGb: 0.5, cloudBackupGb: 0});
    expect(PLAN_LIMITS.basic).toMatchObject({maxDevices: 2, recoveryCases: 2, storageGb: 10, cloudBackupGb: 1});
    expect(PLAN_LIMITS.pro).toMatchObject({maxDevices: 3, recoveryCases: 3, storageGb: 20, cloudBackupGb: 50});
    expect(PLAN_LIMITS.enterprise).toMatchObject({maxDevices: null, recoveryCases: null, storageGb: 110, cloudBackupGb: 500});
    const prices = Object.fromEntries(DEFAULT_BILLING_PLANS.map((plan) => [plan.id, plan.monthlyUsd]));
    expect(prices).toEqual({free: 0, basic: 19.99, pro: 29.99, enterprise: 99.99});
    for (const plan of DEFAULT_BILLING_PLANS) {
      expect(plan.deviceTrackingLimit).toBe(limitsFor(plan.id).maxDevices);
      expect(plan.recoveryCasesLimit).toBe(limitsFor(plan.id).recoveryCases);
      expect(plan.storageGb).toBe(limitsFor(plan.id).storageGb);
      expect(plan.cloudBackupGb).toBe(limitsFor(plan.id).cloudBackupGb);
    }
  });

  test('Free and Basic use a fixed 5-mile policy; a stored setting is ignored', () => {
    for (const planId of ['free', 'basic']) {
      const e = lostModeEntitlements({planId, configuredThresholdMiles: 9});
      expect(e.proximity).toMatchObject({thresholdMiles: 5, configurable: false, maxMiles: 5});
      expect(validateThresholdSetting(planId, 8)).toEqual({ok: false, code: 'PROXIMITY_NOT_CONFIGURABLE_ON_PLAN'});
    }
  });

  test('Pro and Enterprise may set 5 to 10 miles, never below 5', () => {
    for (const planId of ['pro', 'enterprise']) {
      expect(lostModeEntitlements({planId, configuredThresholdMiles: 8}).proximity.thresholdMiles).toBe(8);
      expect(lostModeEntitlements({planId, configuredThresholdMiles: 2}).proximity.thresholdMiles).toBe(5);
      expect(lostModeEntitlements({planId, configuredThresholdMiles: 50}).proximity.thresholdMiles).toBe(10);
      expect(validateThresholdSetting(planId, 4.9).ok).toBe(false);
      expect(validateThresholdSetting(planId, 10.1).ok).toBe(false);
      expect(validateThresholdSetting(planId, 7.25)).toEqual({ok: true, miles: 7.3});
    }
  });

  test('an expired trial or a lapsed paid plan suspends Lost Mode; same-device and audit checks are never optional', () => {
    expect(lostModeEntitlements({planId: 'free', servicesSuspended: true})).toMatchObject({suspended: true, suspensionReason: 'TRIAL_EXPIRED', crossDeviceLostMode: false});
    expect(lostModeEntitlements({planId: 'pro', subscriptionInactive: true})).toMatchObject({suspended: true, suspensionReason: 'SUBSCRIPTION_INACTIVE'});
    for (const planId of ['free', 'basic', 'pro', 'enterprise']) {
      expect(lostModeEntitlements({planId})).toMatchObject({samePhysicalDevicePrevention: 'always', ownershipAndAuditChecks: 'always'});
    }
  });

  test('overlay levels per plan', () => {
    expect(lostModeEntitlements({planId: 'free'})).toMatchObject({desktopManagement: 'trial', riskAssessment: 'none'});
    expect(lostModeEntitlements({planId: 'basic'})).toMatchObject({desktopManagement: 'standard', riskAssessment: 'standard'});
    expect(lostModeEntitlements({planId: 'pro'})).toMatchObject({desktopManagement: 'advanced', riskAssessment: 'advanced', organizationPolicies: false});
    expect(lostModeEntitlements({planId: 'enterprise'})).toMatchObject({desktopManagement: 'organization', organizationPolicies: true});
  });
});

'use strict';
/**
 * The one place plan quantities live on the server (Integrated Lost Mode, Proximity Security & Subscription
 * Policy, 4 Dec 2026, section 2: the billing page is the source of truth for prices and displayed limits).
 *
 * Prices are unchanged. Device tracking and recovery-case limits follow section 2 (Free 1/1, Basic 2/2, Pro 3/3,
 * Enterprise unlimited); Free storage is 0.5 GB. A lower limit never removes anything a user already has: it only
 * refuses NEW devices, cases or uploads above the limit.
 */

// receiptUploadsPerMonth: PROPOSED launch quotas for the Smart Receipt Vault (AI Receipt guide section 16 asks for concrete
// numbers before launch). Product owner to confirm; null = unlimited.
const PLAN_LIMITS = Object.freeze({
  free: Object.freeze({storageGb: 0.5, maxDevices: 1, recoveryCases: 1, cloudBackupGb: 0, receiptUploadsPerMonth: 10}),
  basic: Object.freeze({storageGb: 10, maxDevices: 2, recoveryCases: 2, cloudBackupGb: 1, receiptUploadsPerMonth: 50}),
  pro: Object.freeze({storageGb: 20, maxDevices: 3, recoveryCases: 3, cloudBackupGb: 50, receiptUploadsPerMonth: 200}),
  enterprise: Object.freeze({storageGb: 110, maxDevices: null, recoveryCases: null, cloudBackupGb: 500, receiptUploadsPerMonth: null}),
});

/** Free is a time-limited trial, not a permanent tier (section 7.1). Promotional length needs an approved campaign. */
const STANDARD_TRIAL_DAYS = 15;
const PROMOTIONAL_TRIAL_DAYS = 20;

function normalizePlanId(planId) {
  const value = String(planId || '').toLowerCase();
  if (value === 'enterprise') return 'enterprise';
  if (value === 'pro' || value === 'professional') return 'pro';
  if (value === 'basic' || value === 'personal') return 'basic';
  return 'free'; // unknown plan ids fail closed to the lowest tier
}

function limitsFor(planId) {
  return PLAN_LIMITS[normalizePlanId(planId)];
}

module.exports = {PLAN_LIMITS, PROMOTIONAL_TRIAL_DAYS, STANDARD_TRIAL_DAYS, limitsFor, normalizePlanId};

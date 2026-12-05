'use strict';
/**
 * Receipt upload quotas (approved: Free 10, Basic 50, Pro 200, Enterprise unlimited per month).
 *
 * Counting policy (enforced in service.createReceipt under a per-account advisory lock):
 *  - The period is the calendar month in UTC; usage resets at 00:00 UTC on the 1st.
 *  - One unit = one upload ACCEPTED into the vault (a receipts row was created), whatever happens to it afterwards:
 *    receipts later deleted by the owner, removed by retention, or rejected by the malware scan still count, so deleting and
 *    re-uploading cannot reset the quota.
 *  - Refused uploads do not count: invalid or oversized files (400/413/415), exact duplicates (409), uploads over the quota
 *    (402), and uploads refused by the trial gate.
 *  - Re-reviewing, linking, downloading and processing retries never count.
 *
 * Kept here, not in a shared plan-limits module, so the Receipt Vault branch stays independent of the Lost Mode branch.
 * When both are merged, move receiptUploadsPerMonth into the shared plan limits and delete this map.
 */

const RECEIPT_UPLOADS_PER_MONTH = Object.freeze({free: 10, basic: 50, pro: 200, enterprise: null}); // null = unlimited

function normalizePlanId(planId) {
  const value = String(planId || '').toLowerCase();
  if (value === 'enterprise') return 'enterprise';
  if (value === 'pro' || value === 'professional') return 'pro';
  if (value === 'basic' || value === 'personal') return 'basic';
  return 'free'; // unknown plan ids fail closed to the lowest tier
}

function receiptUploadLimit(planId) {
  return RECEIPT_UPLOADS_PER_MONTH[normalizePlanId(planId)];
}

function quotaPeriod(now = new Date()) {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

module.exports = {RECEIPT_UPLOADS_PER_MONTH, normalizePlanId, quotaPeriod, receiptUploadLimit};

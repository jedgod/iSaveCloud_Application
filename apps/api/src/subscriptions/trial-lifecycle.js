'use strict';
/**
 * Free-trial lifecycle (policy section 7.1). Free is a time-limited trial: 15 days by default, 20 days only through
 * an APPROVED promotional campaign. The length is decided here on the server and stored per account as
 * trial_started_at / trial_expires_at; clients never supply it.
 *
 * The tables (trial_campaigns, trial_lifecycle_events) come from db/migrations/20261211_lost_mode_subscription_policy.sql.
 * Until that migration is applied every signup gets the standard length and events are not recorded: a missing
 * table must never block account creation.
 */

const {PROMOTIONAL_TRIAL_DAYS, STANDARD_TRIAL_DAYS} = require('../billing/plan-limits');

const CAMPAIGN_CODE = /^[A-Za-z0-9_-]{3,64}$/;
const MISSING_TABLE = new Set(['42P01', '3F000']);

/**
 * @returns {Promise<{days:number, campaignCode:string|null}>} 20 days only for an approved campaign that is open now;
 *   an unknown, unapproved, closed or malformed code silently falls back to the standard length.
 */
async function resolveTrialLength(db, campaignCode, now = new Date()) {
  const standard = {days: STANDARD_TRIAL_DAYS, campaignCode: null};
  if (!campaignCode || !CAMPAIGN_CODE.test(String(campaignCode))) return standard;
  try {
    const result = await db.query(
      `SELECT code, trial_days FROM trial_campaigns
        WHERE lower(code) = lower($1) AND approved_at IS NOT NULL AND approved_by IS NOT NULL AND active
          AND starts_at <= $2 AND (ends_at IS NULL OR ends_at > $2)
        LIMIT 1`,
      [String(campaignCode), now],
    );
    const row = result.rows[0];
    if (!row || Number(row.trial_days) !== PROMOTIONAL_TRIAL_DAYS) return standard;
    return {days: PROMOTIONAL_TRIAL_DAYS, campaignCode: row.code};
  } catch (error) {
    if (MISSING_TABLE.has(error?.code)) return standard;
    throw error;
  }
}

function trialExpiry(startedAt, days) {
  return new Date(new Date(startedAt).getTime() + days * 86400000);
}

/** Best effort: the account row already holds the authoritative dates; the event table is the history. */
async function recordTrialEvent(db, {userId, type, startedAt = null, expiresAt = null, campaignCode = null, details = {}}) {
  try {
    await db.query(
      `INSERT INTO trial_lifecycle_events (user_id, event_type, trial_started_at, trial_expires_at, campaign_code, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [String(userId), type, startedAt, expiresAt, campaignCode, JSON.stringify(details)],
    );
  } catch (error) {
    if (!MISSING_TABLE.has(error?.code)) console.warn(`[trial] could not record ${type}: ${error.message}`);
  }
}

module.exports = {recordTrialEvent, resolveTrialLength, trialExpiry};

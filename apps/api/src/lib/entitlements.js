'use strict';
/**
 * Database-authoritative entitlement checks for the live API.
 *
 * Plan, status and limits are read from the `users` row inside the caller's transaction. Claims inside the
 * access token (planId / tier) are NEVER used here: a token minted before a downgrade must not keep its old limits.
 */

const PLAN_DEFAULT_MAX_DEVICES = {free: 1, basic: 5, pro: 25, enterprise: null};
const ACTIVE_STATUSES = new Set(['active', 'trialing']);

function normalizePlanId(planId) {
  const value = String(planId || '').toLowerCase();
  if (value === 'enterprise') return 'enterprise';
  if (value === 'pro' || value === 'professional') return 'pro';
  if (value === 'basic' || value === 'personal') return 'basic';
  return 'free'; // unknown plan ids fail closed to the lowest tier
}

/** Serialise registrations for one user. Held until the surrounding transaction commits or rolls back. */
async function lockUserForDeviceRegistration(client, userId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`device-registration:${userId}`]);
}

async function loadDeviceEntitlement(client, userId) {
  const result = await client.query(
    `SELECT COALESCE(plan_id, plan, 'free') AS plan_id, subscription_status, max_devices
       FROM users WHERE id::text = $1 LIMIT 1`,
    [String(userId)],
  );
  if (!result.rowCount) return {found: false};

  const row = result.rows[0];
  const planId = normalizePlanId(row.plan_id);
  const status = String(row.subscription_status || 'active').toLowerCase();
  const maxDevices = row.max_devices == null ? PLAN_DEFAULT_MAX_DEVICES[planId] : Number(row.max_devices);
  // A paid plan whose subscription is not active/trialing is anomalous (reconciliation moves lapsed accounts to free).
  const inactive = planId !== 'free' && !ACTIVE_STATUSES.has(status);
  return {found: true, planId, status, maxDevices: Number.isFinite(maxDevices) ? maxDevices : PLAN_DEFAULT_MAX_DEVICES[planId], inactive};
}

/**
 * Must be called inside an open transaction. Takes the per-user lock BEFORE reading entitlement and counting,
 * so lookup, count and the caller's INSERT are one serialised unit.
 * @returns {{allowed:true, entitlement:object}|{allowed:false, status:number, body:object}}
 */
async function checkDeviceRegistrationAllowed(client, userId) {
  await lockUserForDeviceRegistration(client, userId);
  const entitlement = await loadDeviceEntitlement(client, userId);

  if (!entitlement.found) {
    return {allowed: false, status: 403, body: {error: 'Account not found', code: 'ACCOUNT_NOT_FOUND'}};
  }
  if (entitlement.inactive) {
    return {
      allowed: false,
      status: 403,
      body: {error: 'Your subscription is not active', code: 'SUBSCRIPTION_INACTIVE', currentPlan: entitlement.planId},
    };
  }
  if (entitlement.maxDevices != null) {
    const count = await client.query('SELECT COUNT(*)::int AS count FROM devices WHERE "userId" = $1', [String(userId)]);
    if (Number(count.rows[0]?.count || 0) >= entitlement.maxDevices) {
      return {
        allowed: false,
        status: 402, // existing client contract for "upgrade to add more devices"
        body: {
          error: 'Device limit reached',
          code: 'DEVICE_LIMIT_REACHED',
          upgradeRequired: true,
          currentPlan: entitlement.planId,
          requiredPlan: 'basic',
          limits: {devices: entitlement.maxDevices},
        },
      };
    }
  }
  return {allowed: true, entitlement};
}

module.exports = {
  ACTIVE_STATUSES,
  PLAN_DEFAULT_MAX_DEVICES,
  checkDeviceRegistrationAllowed,
  loadDeviceEntitlement,
  lockUserForDeviceRegistration,
  normalizePlanId,
};

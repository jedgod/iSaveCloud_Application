'use strict';
/**
 * Authoritative subscription reconciliation.
 *
 * Entitlements are NEVER derived from webhook payload contents or client input.
 * A webhook only tells us "something changed for this user"; the plan we apply
 * is whatever the billing provider's own API reports right now. Because we
 * always re-read current provider state under a per-user lock, a delayed or
 * re-ordered event cannot restore a cancelled subscription, and replays are
 * harmless.
 */

const TIER_ORDER = {free: 0, basic: 1, pro: 2, enterprise: 3};

const ENTITLEMENT_TO_PLAN = {
  basic_access: 'basic',
  pro_access: 'pro',
  enterprise_access: 'enterprise',
};

const PRODUCT_TO_PLAN = {
  isavecloud_basic_monthly: 'basic',
  isavecloud_pro_monthly: 'pro',
  isavecloud_enterprise_monthly: 'enterprise',
  isavecloud_personal_monthly: 'basic',
  isavecloud_professional_monthly: 'pro',
  isave_basic_monthly: 'basic',
  isave_pro_monthly: 'pro',
  isave_enterprise_monthly: 'enterprise',
};

const PLAN_LIMITS = {
  free: {storageLimitGb: 3, maxDevices: 1},
  basic: {storageLimitGb: 10, maxDevices: 5},
  pro: {storageLimitGb: 20, maxDevices: 25},
  enterprise: {storageLimitGb: 110, maxDevices: null},
};

const APP_USER_ID_PATTERN = /^[A-Za-z0-9._:@-]{1,128}$/;
const EVENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

class ProviderUnavailableError extends Error {
  constructor(message = 'Billing provider state could not be verified') {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

class InvalidEventError extends Error {
  constructor(message = 'Invalid billing event') {
    super(message);
    this.name = 'InvalidEventError';
  }
}

function toDate(value) {
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Highest plan backed by an entitlement that is active right now.
 * Unknown entitlements, malformed or past expiry dates are ignored (fail closed to free).
 */
function derivePlanFromSubscriber(subscriber, now = new Date()) {
  let best = {plan: 'free', expiresAt: null, productId: null, purchasedAt: null};
  const entitlements =
    subscriber && typeof subscriber.entitlements === 'object' && subscriber.entitlements
      ? subscriber.entitlements
      : {};

  for (const [entitlementId, entitlement] of Object.entries(entitlements)) {
    if (!entitlement || typeof entitlement !== 'object') continue;
    const plan =
      ENTITLEMENT_TO_PLAN[entitlementId] ||
      PRODUCT_TO_PLAN[String(entitlement.product_identifier || '')];
    if (!plan) continue;

    const expires = toDate(entitlement.expires_date);
    const grace = toDate(entitlement.grace_period_expires_date);
    if (expires === undefined || grace === undefined) continue; // unparsable date: do not grant

    // null expiry = non-expiring (lifetime) entitlement; otherwise the later of expiry/grace must be in the future.
    let effectiveEnd = expires;
    if (expires && grace && grace.getTime() > expires.getTime()) effectiveEnd = grace;
    if (effectiveEnd && effectiveEnd.getTime() <= now.getTime()) continue;

    if (TIER_ORDER[plan] > TIER_ORDER[best.plan]) {
      best = {
        plan,
        expiresAt: effectiveEnd,
        productId: entitlement.product_identifier || null,
        purchasedAt: toDate(entitlement.purchase_date) || null,
      };
    }
  }
  return best;
}

/** App user ids an event concerns (purchases, plus both sides of a TRANSFER). Anonymous ids are skipped. */
function collectAppUserIds(event) {
  const raw = [event?.app_user_id, event?.original_app_user_id];
  for (const key of ['transferred_from', 'transferred_to']) {
    if (Array.isArray(event?.[key])) raw.push(...event[key].slice(0, 10));
  }
  const ids = new Set();
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    if (value.startsWith('$RCAnonymousID:')) continue;
    if (!APP_USER_ID_PATTERN.test(value)) continue;
    ids.add(value);
  }
  return [...ids].sort(); // stable order => consistent lock order, no deadlocks
}

async function applyDerivedPlan(client, userId, derived) {
  const current = await client.query(
    `SELECT COALESCE(plan_id, plan, 'free') AS plan_id FROM users WHERE id::text = $1 FOR UPDATE`,
    [userId],
  );
  if (!current.rowCount) return {userId, changed: false, reason: 'unknown_user'};

  const currentPlan = String(current.rows[0].plan_id || 'free').toLowerCase();
  const paid = derived.plan !== 'free';

  // An unexpired administrative override (Super Admin, audited, time-limited) is not downgraded by provider state; a
  // provider entitlement that is HIGHER than the override still wins. Expired overrides are closed here.
  await client.query(
    `UPDATE subscriptions SET status = 'expired', updated_at = now()
      WHERE user_id = $1 AND provider = 'admin_override' AND status = 'active' AND current_period_end <= NOW()`,
    [userId],
  );
  const override = await client.query(
    `SELECT plan_id FROM subscriptions
      WHERE user_id = $1 AND provider = 'admin_override' AND status = 'active' AND current_period_end > NOW()
      ORDER BY current_period_end DESC LIMIT 1`,
    [userId],
  );
  if (override.rowCount && (TIER_ORDER[String(override.rows[0].plan_id)] ?? 0) >= TIER_ORDER[derived.plan]) {
    return {userId, changed: false, reason: 'admin_override_active'};
  }

  // Never convert a free/trial account to "expired" because of a provider event with no paid entitlement.
  if (!paid && currentPlan === 'free') return {userId, changed: false, reason: 'already_free'};

  const limits = PLAN_LIMITS[derived.plan];
  await client.query(
    `UPDATE users
        SET plan = $1::text, plan_id = $1::text, subscription_status = $2, card_on_file = $3,
            storage_limit_gb = $4, max_devices = $5, revenuecat_customer_id = $6
      WHERE id::text = $6`,
    [derived.plan, paid ? 'active' : 'expired', paid, limits.storageLimitGb, limits.maxDevices, userId],
  );
  // Parameter $6 doubles as the customer id and the row selector (app_user_id === users.id).

  const status = paid ? 'active' : 'expired';
  const updated = await client.query(
    `UPDATE subscriptions
        SET plan_id = $2, status = $3, provider_subscription_id = COALESCE($4, provider_subscription_id),
            current_period_start = COALESCE($5, current_period_start), current_period_end = $6, updated_at = now()
      WHERE user_id = $1 AND provider = 'revenuecat'`,
    [userId, derived.plan === 'free' ? currentPlan : derived.plan, status, derived.productId, derived.purchasedAt, derived.expiresAt],
  );
  if (!updated.rowCount && paid) {
    await client.query(
      `INSERT INTO subscriptions (id, user_id, plan_id, provider, provider_customer_id, provider_subscription_id, status, current_period_start, current_period_end)
       VALUES ($1, $2, $3, 'revenuecat', $2, $4, $5, $6, $7)`,
      [`sub_${require('crypto').randomUUID()}`, userId, derived.plan, derived.productId, status, derived.purchasedAt, derived.expiresAt],
    );
  }

  return {userId, changed: true, from: currentPlan, to: derived.plan};
}

/**
 * Process one provider event exactly once.
 * - dedupes on the provider's unique event id (insert in the same transaction as the state change, so a failed
 *   attempt rolls back and the provider's retry is processed);
 * - serialises per user with a transaction-scoped advisory lock;
 * - re-fetches authoritative subscriber state while holding the lock.
 */
async function processRevenueCatEvent({pool, getSubscriber, event, now = new Date()}) {
  if (!event || typeof event !== 'object') throw new InvalidEventError('Missing event');
  const eventId = String(event.id || event.event_id || '');
  if (!EVENT_ID_PATTERN.test(eventId)) throw new InvalidEventError('Missing or invalid event id');
  const eventType = String(event.type || 'UNKNOWN').slice(0, 64);

  if (eventType === 'TEST') return {status: 'ignored', reason: 'test_event'};

  const userIds = collectAppUserIds(event);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const userId of userIds) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`billing-user:${userId}`]);
    }

    const inserted = await client.query(
      `INSERT INTO revenuecat_webhook_events (event_id, event_type, app_user_id, product_id, entitlement_id, payload)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (event_id) DO NOTHING RETURNING id`,
      [
        eventId,
        eventType,
        userIds[0] || null,
        event.product_id ? String(event.product_id).slice(0, 200) : null,
        event.entitlement_id ? String(event.entitlement_id).slice(0, 200) : null,
        JSON.stringify({event: {id: eventId, type: eventType, app_user_id: userIds[0] || null}}), // minimal; no raw payload retention
      ],
    );
    if (!inserted.rowCount) {
      await client.query('ROLLBACK');
      return {status: 'duplicate'};
    }

    const results = [];
    for (const userId of userIds) {
      const known = await client.query('SELECT 1 FROM users WHERE id::text = $1', [userId]);
      if (!known.rowCount) {
        results.push({userId, changed: false, reason: 'unknown_user'});
        continue;
      }
      let provider;
      try {
        provider = await getSubscriber(userId);
      } catch {
        throw new ProviderUnavailableError();
      }
      if (!provider || provider.configured === false || !provider.subscriber) throw new ProviderUnavailableError();
      results.push(await applyDerivedPlan(client, userId, derivePlanFromSubscriber(provider.subscriber, now)));
    }

    await client.query('COMMIT');
    return {status: 'processed', results};
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Administrative plan override: the ONLY supported way for staff to change a user's plan. Goes through the same ledger
 * (`subscriptions`) and the same limit table as provider reconciliation, so plan, status, limits and ledger cannot
 * disagree (the old admin action wrote users.plan_id alone and left max_devices/storage unchanged).
 *
 * Time-limited (1-90 days), requires a written reason, and writes a billing_events audit row in the same transaction.
 * The caller authorises the actor (operations.js: Super Admin only).
 */
async function applyAdminPlanOverride(client, {userId, planId, reason, actorId, days = 30}) {
  const plan = String(planId || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PLAN_LIMITS, plan)) throw Object.assign(new Error('Unknown plan'), {status: 400});
  const why = String(reason || '').trim();
  if (why.length < 10 || why.length > 500) throw Object.assign(new Error('Provide a reason of 10-500 characters.'), {status: 400});
  const span = Number(days);
  if (!Number.isInteger(span) || span < 1 || span > 90) throw Object.assign(new Error('Override duration must be 1-90 days.'), {status: 400});

  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`billing-user:${userId}`]);
  const current = await client.query(`SELECT COALESCE(plan_id, plan, 'free') AS plan_id FROM users WHERE id::text = $1 FOR UPDATE`, [String(userId)]);
  if (!current.rowCount) throw Object.assign(new Error('Account not found.'), {status: 404});
  const from = String(current.rows[0].plan_id || 'free').toLowerCase();
  const limits = PLAN_LIMITS[plan];

  await client.query(
    `UPDATE users SET plan = $1::text, plan_id = $1::text,
            subscription_status = CASE WHEN $1::text = 'free' THEN subscription_status ELSE 'active' END,
            storage_limit_gb = $2, max_devices = $3
      WHERE id::text = $4`,
    [plan, limits.storageLimitGb, limits.maxDevices, String(userId)],
  );

  const expiresAt = (await client.query(`SELECT NOW() + make_interval(days => $1::int) AS at`, [span])).rows[0].at;
  const updated = await client.query(
    `UPDATE subscriptions SET plan_id = $2, status = 'active', current_period_start = NOW(), current_period_end = $3, updated_at = now()
      WHERE user_id = $1 AND provider = 'admin_override'`,
    [String(userId), plan, expiresAt],
  );
  if (!updated.rowCount) {
    await client.query(
      `INSERT INTO subscriptions (id, user_id, plan_id, provider, status, current_period_start, current_period_end)
       VALUES ($1, $2, $3, 'admin_override', 'active', NOW(), $4)`,
      [`ovr_${require('crypto').randomUUID()}`, String(userId), plan, expiresAt],
    );
  }
  await client.query(
    `INSERT INTO billing_events (user_id, category, action, plan_id, provider, status, metadata)
     VALUES ($1, 'billing', 'ADMIN_PLAN_OVERRIDE', $2, 'admin', 'success', $3::jsonb)`,
    [String(userId), plan, JSON.stringify({from, to: plan, reason: why, actorId: String(actorId), expiresAt})],
  );
  return {from, to: plan, expiresAt};
}

/**
 * Close expired administrative overrides. Accounts with no provider relationship (no revenuecat_customer_id) return to
 * the free plan; accounts that DO have a provider subscription are left to reconciliation, which re-reads provider
 * state. Run periodically (scripts/expire-admin-overrides.js).
 */
async function expireAdminOverrides(client) {
  const expired = await client.query(
    `SELECT user_id FROM subscriptions WHERE provider = 'admin_override' AND status = 'active' AND current_period_end <= NOW()`,
  );
  const downgraded = [];
  for (const {user_id: userId} of expired.rows) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`billing-user:${userId}`]);
    await client.query(`UPDATE subscriptions SET status = 'expired', updated_at = now() WHERE user_id = $1 AND provider = 'admin_override' AND status = 'active'`, [userId]);
    const user = await client.query(`SELECT revenuecat_customer_id FROM users WHERE id::text = $1`, [userId]);
    if (user.rowCount && !user.rows[0].revenuecat_customer_id) {
      const free = PLAN_LIMITS.free;
      await client.query(`UPDATE users SET plan = 'free', plan_id = 'free', storage_limit_gb = $2, max_devices = $3 WHERE id::text = $1`, [userId, free.storageLimitGb, free.maxDevices]);
      downgraded.push(userId);
    }
  }
  return {closed: expired.rowCount, downgraded};
}

module.exports = {
  applyAdminPlanOverride,
  expireAdminOverrides,
  ENTITLEMENT_TO_PLAN,
  InvalidEventError,
  PLAN_LIMITS,
  ProviderUnavailableError,
  applyDerivedPlan,
  collectAppUserIds,
  derivePlanFromSubscriber,
  processRevenueCatEvent,
};

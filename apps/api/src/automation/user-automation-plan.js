'use strict';

const {ACTIVE_STATUSES, normalizePlanId} = require('../lib/entitlements');

/**
 * PROPOSED limits for personal workflows by plan. They are not confirmed product limits: change them here, in one place,
 * once the product decision is made. Only the creation of NEW workflows is limited; existing workflows, history and
 * audit records are never removed because a plan is lower or has lapsed.
 */
const WORKFLOW_LIMITS = {free: 3, basic: 10, pro: 25, enterprise: 50};
const ACTIVE_WORKFLOW_LIMITS = {free: 1, basic: 5, pro: 15, enterprise: 50};

const fail = (status, message, code, extra) => Object.assign(new Error(message), {status, code, extra});

/**
 * The plan comes from the users row in the database, never from a token. If the account row cannot be found
 * (for example a deleted account), nothing is limited here: other checks refuse the request anyway.
 */
async function loadPlan(db, userId) {
  const row = (await db.query(
    `SELECT COALESCE(to_jsonb(u)->>'plan_id', to_jsonb(u)->>'plan', 'free') AS plan_id, to_jsonb(u)->>'subscription_status' AS status FROM users u WHERE u.id::text=$1 LIMIT 1`, [String(userId)])).rows[0];
  if (!row) return {found: false, planId: 'free', status: 'active', inactive: false};
  const planId = normalizePlanId(row.plan_id);
  const status = String(row.status || 'active').toLowerCase();
  return {found: true, planId, status, inactive: planId !== 'free' && !ACTIVE_STATUSES.has(status)};
}

/** Throws a plan error when a new workflow may not be created. */
async function assertCanAddWorkflow(db, userId) {
  const plan = await loadPlan(db, userId);
  if (!plan.found) return plan;
  if (plan.inactive) throw fail(403, 'Your subscription is not active, so new workflows cannot be created. Your existing workflows and history are kept.', 'SUBSCRIPTION_INACTIVE', {currentPlan: plan.planId});
  const count = Number((await db.query(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status<>'ARCHIVED'`, [String(userId)])).rows[0].n);
  const limit = WORKFLOW_LIMITS[plan.planId];
  if (count >= limit) throw fail(402, `Your ${plan.planId} plan includes ${limit} workflow${limit === 1 ? '' : 's'}. Archive one or upgrade to add more.`, 'WORKFLOW_LIMIT_REACHED', {currentPlan: plan.planId, limits: {workflows: limit}, upgradeRequired: plan.planId !== 'enterprise'});
  return plan;
}

/** Throws when a workflow may not be switched on (activate or enable). Pausing is always allowed. */
async function assertCanActivateWorkflow(db, userId) {
  const plan = await loadPlan(db, userId);
  if (!plan.found) return plan;
  if (plan.inactive) throw fail(403, 'Your subscription is not active, so workflows cannot be switched on. You can still view and pause them.', 'SUBSCRIPTION_INACTIVE', {currentPlan: plan.planId});
  const active = Number((await db.query(`SELECT COUNT(*) AS n FROM user_automation_workflows WHERE user_id=$1 AND status='ACTIVE'`, [String(userId)])).rows[0].n);
  const limit = ACTIVE_WORKFLOW_LIMITS[plan.planId];
  if (active >= limit) throw fail(402, `Your ${plan.planId} plan allows ${limit} active workflow${limit === 1 ? '' : 's'}. Pause one or upgrade.`, 'ACTIVE_LIMIT_REACHED', {currentPlan: plan.planId, limits: {activeWorkflows: limit}, upgradeRequired: plan.planId !== 'enterprise'});
  return plan;
}

module.exports = {WORKFLOW_LIMITS, ACTIVE_WORKFLOW_LIMITS, loadPlan, assertCanAddWorkflow, assertCanActivateWorkflow};

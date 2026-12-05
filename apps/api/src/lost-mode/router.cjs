'use strict';
/**
 * Lost Mode and entitlement API (policy section 8.2). Mounted under /api and /api/v1 after the global trial and
 * command policies, so an expired trial is refused before any of this runs.
 *
 *   POST /devices/:id/lost-mode/authorize   evaluate only; records the decision; never dispatches
 *   POST /devices/:id/lost-mode/activate    evaluates AGAIN at dispatch time, then queues through R7
 *   GET  /devices/:id/lost-mode/status      the real command lifecycle
 *   GET  /subscriptions/entitlements        server-calculated plan, trial and Lost Mode entitlements
 *   GET  /lost-mode/policy, PUT /lost-mode/policy   the account's proximity threshold (Pro/Enterprise: 5–10 miles)
 *
 * Stolen-device reports are POST /recovery/stolen-reports (routes/recovery.js), a separate workflow.
 */

const {Router} = require('express');
const {getCurrentDeviceId} = require('../lib/same-device');
const {limitsFor} = require('../billing/plan-limits');
const {validateThresholdSetting} = require('./entitlements.cjs');
const {assess, lifecycleOf, loadEntitlement, recordDecision} = require('./service.cjs');

const DEVICE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const STATUS_BY_DECISION = {APPROVED: 200, REQUIRES_VERIFICATION: 200, BLOCKED: 200};

function initiatorOf(req) {
  const fromBody = typeof req.body?.initiatorDeviceId === 'string' ? req.body.initiatorDeviceId.trim() : '';
  return fromBody || getCurrentDeviceId(req) || null;
}

function publicView(assessment) {
  const {result, entitlement, capability, proximity} = assessment;
  return {
    decision: result.decision,
    requirements: result.requirements,
    reasons: result.userReasons,
    // Owners see the distance check's outcome and the target's location AGE, never the raw fraud signals.
    proximity: assessment.owned
      ? {status: proximity.status, thresholdMiles: proximity.thresholdMiles, measuredMiles: proximity.measuredMiles, lowerBoundMiles: proximity.lowerBoundMiles, targetLocation: proximity.targetLocation}
      : null,
    capability: assessment.owned && capability?.supported ? {provider: capability.provider, note: capability.note} : null,
    plan: {id: entitlement.planId, suspended: entitlement.suspended},
  };
}

function createLostModeRouter({pool, requireAuth, resolveStepUp, requireRecentAuthentication}) {
  const router = Router();

  router.post('/devices/:deviceId/lost-mode/authorize', requireAuth, resolveStepUp, async (req, res, next) => {
    try {
      if (!DEVICE_ID.test(req.params.deviceId)) return res.status(400).json({code: 'BAD_DEVICE'});
      const initiatorDeviceId = initiatorOf(req);
      const assessment = await assess({db: pool, user: req.user, stepUp: req.stepUp, targetDeviceId: req.params.deviceId, initiatorDeviceId, body: req.body || {}});
      const decisionId = await recordDecision(pool, {
        userId: String(req.user.id), targetDeviceId: req.params.deviceId, initiatorDeviceId, phase: 'authorize', assessment, initiatorLocation: req.body?.initiatorLocation,
      });
      return res.status(STATUS_BY_DECISION[assessment.result.decision]).json({decisionId, ...publicView(assessment)});
    } catch (error) {
      return next(error);
    }
  });

  router.post('/devices/:deviceId/lost-mode/activate', requireAuth, resolveStepUp, async (req, res, next) => {
    try {
      if (!DEVICE_ID.test(req.params.deviceId)) return res.status(400).json({code: 'BAD_DEVICE'});
      const key = String(req.header('idempotency-key') || '');
      if (key.length < 16 || key.length > 128) return res.status(400).json({code: 'IDEMPOTENCY_KEY_REQUIRED', error: 'A valid Idempotency-Key is required'});
      const initiatorDeviceId = initiatorOf(req);
      const userId = String(req.user.id);
      // Re-evaluated now, from the records as they are now: an earlier authorize result is never reused.
      const assessment = await assess({db: pool, user: req.user, stepUp: req.stepUp, targetDeviceId: req.params.deviceId, initiatorDeviceId, body: req.body || {}});
      const record = (extra = {}) =>
        recordDecision(pool, {userId, targetDeviceId: req.params.deviceId, initiatorDeviceId, phase: 'activate', assessment, initiatorLocation: req.body?.initiatorLocation, idempotencyKey: key, ...extra});

      if (assessment.result.decision !== 'APPROVED') {
        const decisionId = await record();
        return res.status(assessment.result.decision === 'BLOCKED' ? 403 : 428).json({decisionId, dispatched: false, ...publicView(assessment)});
      }
      if (assessment.capability.provider === 'tenant_mdm') {
        // Tenant MDM Lost Mode belongs to a recovery case (lost_mode_sessions); it is started there, under the same policy.
        const decisionId = await record();
        return res.status(409).json({
          decisionId, dispatched: false, code: 'LOST_MODE_VIA_RECOVERY_CASE', ...publicView(assessment),
          error: 'This device is managed by Tenant MDM: start Lost Mode from its recovery case.',
          path: '/recovery/cases/:caseId/lost-mode',
        });
      }

      let command;
      try {
        command = await require('../r7/commands.cjs').enqueue({
          pool,
          actor: {id: userId, suspended: Boolean(req.user.operations_suspended), deleted: Boolean(req.user.account_deleted_at), currentDeviceId: initiatorDeviceId},
          deviceId: req.params.deviceId,
          action: assessment.capability.action,
          requestKey: key,
          stepUp: req.stepUp,
          payload: {},
        });
      } catch (error) {
        // The R7 gateway applies its own checks (attestation freshness, Device Owner state); its refusal is final.
        const decisionId = await record({dispatchRefusal: error.code || 'COMMAND_UNAVAILABLE'});
        return res.status(error.status || 503).json({decisionId, dispatched: false, decision: 'BLOCKED', code: error.status ? error.code : 'COMMAND_UNAVAILABLE', error: error.status ? error.message : 'Command delivery is unavailable.'});
      }
      if (command.wake === 'outbox') require('../r7/wake-outbox.cjs').kickCurrent();
      else if (command.wake === 'direct') void require('../services/push-fcm').wakeDevice(userId, req.params.deviceId, 'COMMAND');
      const decisionId = await record({commandId: command.id});
      return res.status(202).json({
        decisionId,
        dispatched: true,
        ...publicView(assessment),
        command: {id: command.id, state: lifecycleOf(command, null), provider: assessment.capability.provider},
        // Submitted is not locked: the device is in Lost Mode only once the status below says VERIFIED.
        lostModeActive: false,
        statusPath: `/devices/${encodeURIComponent(req.params.deviceId)}/lost-mode/status`,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/devices/:deviceId/lost-mode/status', requireAuth, async (req, res, next) => {
    try {
      const userId = String(req.user.id);
      const device = (await pool.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [req.params.deviceId, userId])).rows[0];
      if (!device) return res.status(404).json({error: 'Device not found'});
      let latest = null;
      try {
        latest = (await pool.query(
          `SELECT d.id AS decision_id, d.decision, d.created_at AS decided_at, d.provider, c.*, r.outcome, r.recorded_at AS verified_at
             FROM lost_mode_authorization_decisions d
             LEFT JOIN r7.commands c ON c.id::text = d.command_id
             LEFT JOIN r7.command_results r ON r.command_id = c.id
            WHERE d.user_id = $1 AND d.target_device_id = $2 AND d.phase = 'activate' AND d.command_id IS NOT NULL
            ORDER BY d.created_at DESC LIMIT 1`,
          [userId, device.id],
        )).rows[0] || null;
      } catch (error) {
        if (!['42P01', '3F000', '42703'].includes(error?.code)) throw error;
      }
      const state = latest ? lifecycleOf(latest.state ? latest : null, latest.outcome ? {outcome: latest.outcome} : null) : 'NONE';
      return res.json({
        deviceId: device.id,
        state,
        lostModeActive: state === 'VERIFIED',
        command: latest ? {id: latest.id || null, provider: latest.provider, decidedAt: latest.decided_at, acknowledgedAt: latest.acknowledged_at || null, verifiedAt: latest.outcome === 'verified' ? latest.verified_at : null} : null,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/subscriptions/entitlements', requireAuth, async (req, res, next) => {
    try {
      const entitlement = await loadEntitlement(pool, req.user);
      const planLimits = limitsFor(entitlement.planId);
      return res.json({
        plan: {id: entitlement.planId, subscriptionStatus: req.user.subscription_status || 'trialing'},
        trial: entitlement.trial,
        servicesSuspended: entitlement.suspended,
        suspensionReason: entitlement.suspensionReason,
        limits: {
          storageGb: Number(req.user.storage_limit_gb ?? planLimits.storageGb),
          devices: planLimits.maxDevices == null ? null : Number(req.user.max_devices ?? planLimits.maxDevices),
          recoveryCases: planLimits.recoveryCases,
          cloudBackupGb: planLimits.cloudBackupGb,
          receiptUploadsPerMonth: planLimits.receiptUploadsPerMonth,
        },
        lostMode: {
          crossDeviceLostMode: entitlement.crossDeviceLostMode,
          proximity: entitlement.proximity,
          desktopManagement: entitlement.desktopManagement,
          riskAssessment: entitlement.riskAssessment,
          organizationPolicies: entitlement.organizationPolicies,
          samePhysicalDevicePrevention: entitlement.samePhysicalDevicePrevention,
          ownershipAndAuditChecks: entitlement.ownershipAndAuditChecks,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/lost-mode/policy', requireAuth, async (req, res, next) => {
    try {
      const entitlement = await loadEntitlement(pool, req.user);
      return res.json({proximity: entitlement.proximity});
    } catch (error) {
      return next(error);
    }
  });

  router.put('/lost-mode/policy', requireAuth, requireRecentAuthentication, async (req, res, next) => {
    try {
      const entitlement = await loadEntitlement(pool, req.user);
      if (entitlement.suspended) return res.status(403).json({code: 'SUBSCRIPTION_SUSPENDED'});
      const checked = validateThresholdSetting(entitlement.planId, req.body?.thresholdMiles);
      if (!checked.ok) return res.status(checked.code === 'PROXIMITY_NOT_CONFIGURABLE_ON_PLAN' ? 403 : 400).json(checked);
      const userId = String(req.user.id);
      await require('../r7/util.cjs').transaction(pool, async (client) => {
        await client.query(
          `INSERT INTO lost_mode_policy_settings (user_id, threshold_miles, updated_at) VALUES ($1, $2, now())
           ON CONFLICT (user_id) DO UPDATE SET threshold_miles = EXCLUDED.threshold_miles, updated_at = now()`,
          [userId, checked.miles],
        );
        await require('../r7/audit.cjs').appendAudit(client, {ownerId: userId, type: 'LOST_MODE_POLICY_CHANGED', objectId: userId, details: {thresholdMiles: checked.miles, planId: entitlement.planId}});
      });
      return res.json({proximity: (await loadEntitlement(pool, req.user)).proximity});
    } catch (error) {
      if (['42P01', '3F000'].includes(error?.code)) return res.status(503).json({code: 'POLICY_STORE_UNAVAILABLE', error: 'Lost Mode policy settings are not available yet.'});
      return next(error);
    }
  });

  return router;
}

module.exports = {createLostModeRouter};

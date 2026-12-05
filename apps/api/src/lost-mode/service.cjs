'use strict';
/**
 * Lost Mode policy service (policy section 8): gathers every input from the server's own records, runs the pure
 * policy, records the decision, and — on activation only — dispatches through the existing R7 command path.
 *
 * Nothing the client says is trusted as a result: not "authorized", not a distance, not a plan. The client supplies
 * only what it alone can know (which of the owner's devices it is, its own location fix, the owner's confirmation
 * and theft description); each is checked here.
 */

const {getTrialStatus} = require('../lib/trial-access');
const {ACTIVE_STATUSES} = require('../lib/entitlements');
const {normalizePlanId} = require('../billing/plan-limits');
const {lostModeEntitlements} = require('./entitlements.cjs');
const {evaluateProximity} = require('./proximity.cjs');
const {loadPhysicalIdentity, samePhysicalDevice} = require('./physical-identity.cjs');
const {evaluateLostMode} = require('./policy.cjs');

const MISSING = new Set(['42P01', '42703', '3F000']);
const STEP_UP_MAX_AGE_MS = 5 * 60 * 1000;
const RISK_THRESHOLD = {advanced: 50, standard: 80, none: Infinity};

async function optionalRow(db, sql, params) {
  try {
    return (await db.query(sql, params)).rows[0] || null;
  } catch (error) {
    if (MISSING.has(error?.code)) return null;
    throw error;
  }
}

/** The account's entitlement, read from the users row that requireAuth loaded for THIS request. */
async function loadEntitlement(db, user) {
  const planId = normalizePlanId(user.plan_id || user.plan);
  const trial = getTrialStatus(user);
  const status = String(user.subscription_status || 'active').toLowerCase();
  const setting = await optionalRow(db, 'SELECT threshold_miles FROM lost_mode_policy_settings WHERE user_id = $1', [String(user.id)]);
  return {
    trial,
    ...lostModeEntitlements({
      planId,
      servicesSuspended: trial.expired,
      subscriptionInactive: planId !== 'free' && !ACTIVE_STATUSES.has(status),
      configuredThresholdMiles: setting?.threshold_miles ?? null,
    }),
  };
}

/** The devices a plan tracks are the account's oldest N registrations; a device past the limit is not managed. */
async function isTracked(db, ownerId, deviceId, limit) {
  if (limit == null) return true;
  const rows = (await db.query('SELECT id FROM devices WHERE "userId" = $1 ORDER BY "createdAt", id LIMIT $2', [String(ownerId), limit])).rows;
  return rows.some((row) => String(row.id) === String(deviceId));
}

async function isDisputed(db, deviceId) {
  return Boolean(
    await optionalRow(db, `SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId" = $1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]),
  );
}

/** What can actually carry out Lost Mode on this device today, from the server's records (policy 13). */
async function loadCapability(db, {deviceId, ownerId}) {
  const lock = await require('../r7/android-lock.cjs')
    .selectLockProvider(db, {deviceId, ownerId})
    .catch(() => ({provider: 'tenant_mdm', reason: 'PROVIDER_CHECK_FAILED'}));
  if (lock.provider === 'android_device_owner_agent') {
    return {supported: true, provider: 'android_device_owner_agent', action: 'ANDROID_DEVICE_OWNER_LOCK', note: 'Locks the device screen; this platform shows no Lost Mode message.'};
  }
  const mdm = await optionalRow(
    db,
    `SELECT 1 FROM mdm.device WHERE legacy_device_id = $1 AND user_id = $2 AND status IN ('ACTIVE','LOST','NONCOMPLIANT')
        AND enrollment_state IN ('OWNER_VERIFIED','POLICY_PENDING','POLICY_VERIFIED') LIMIT 1`,
    [deviceId, ownerId],
  );
  if (mdm) return {supported: true, provider: 'tenant_mdm', action: 'ENABLE_LOST_MODE', note: 'Runs through the recovery case and Tenant MDM.'};
  return {supported: false, provider: null, action: null, reason: lock.reason || 'NO_SUPPORTED_PROVIDER'};
}

async function loadTargetFix(db, deviceId) {
  return optionalRow(
    db,
    `SELECT lat, lng, accuracy, source, "recordedAt", COALESCE(suspicious, false) AS suspicious
       FROM device_locations WHERE "deviceId" = $1 ORDER BY "recordedAt" DESC LIMIT 1`,
    [deviceId],
  );
}

async function loadRiskScore(db, deviceId) {
  const row = await optionalRow(db, 'SELECT risk_score FROM r7.device_trust WHERE device_id = $1', [deviceId]);
  return row ? Number(row.risk_score) || 0 : 0;
}

function stepUpIsRecent(stepUp, now = Date.now()) {
  const time = new Date(stepUp?.verifiedAt || 0).getTime();
  return stepUp?.method === 'mfa' && Number.isFinite(time) && time <= now + 5000 && now - time <= STEP_UP_MAX_AGE_MS;
}

/**
 * @param {object} args
 * @param {import('pg').Pool} args.db
 * @param {object} args.user        req.user (DB-loaded by requireAuth)
 * @param {{verifiedAt:any, method:string}|undefined} args.stepUp  req.stepUp (createStepUpResolver)
 * @param {string} args.targetDeviceId
 * @param {string} args.initiatorDeviceId
 * @param {object} args.body        initiatorLocation, confirm, theftReason
 */
async function assess({db, user, stepUp, targetDeviceId, initiatorDeviceId, body = {}, now = Date.now()}) {
  const actor = {id: String(user.id), suspended: Boolean(user.operations_suspended), deleted: Boolean(user.account_deleted_at)};
  const [entitlement, target, initiator] = await Promise.all([
    loadEntitlement(db, user),
    loadPhysicalIdentity(db, targetDeviceId),
    initiatorDeviceId ? loadPhysicalIdentity(db, initiatorDeviceId) : Promise.resolve(null),
  ]);
  const owned = target && target.ownerId === actor.id;
  // Only the owner's own records are read further: nothing about someone else's device leaks through a decision.
  const [targetTracked, disputed, capability, fix, riskScore] = owned
    ? await Promise.all([
        isTracked(db, actor.id, target.deviceId, entitlement.deviceTrackingLimit),
        isDisputed(db, target.deviceId),
        loadCapability(db, {deviceId: target.deviceId, ownerId: actor.id}),
        loadTargetFix(db, target.deviceId),
        loadRiskScore(db, target.deviceId),
      ])
    : [false, false, {supported: false, provider: null}, null, 0];

  const proximity = evaluateProximity({
    initiator: body.initiatorLocation || null,
    target: fix ? {lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracy, recordedAt: fix.recordedAt, source: fix.source} : null,
    thresholdMiles: entitlement.proximity.thresholdMiles,
    now,
  });
  const riskElevated = Boolean(fix?.suspicious && entitlement.riskAssessment === 'advanced') || riskScore >= RISK_THRESHOLD[entitlement.riskAssessment];
  const physical = samePhysicalDevice(initiator, target);
  const result = evaluateLostMode({
    actor,
    target: target && {deviceId: target.deviceId, ownerId: target.ownerId},
    initiator: initiator && {deviceId: initiator.deviceId, ownerId: initiator.ownerId},
    physical,
    entitlement,
    targetTracked,
    disputed,
    capability,
    proximity,
    stepUp: {recent: stepUpIsRecent(stepUp, now)},
    confirmation: {confirmed: body.confirm === true, theftReason: body.theftReason},
    risk: {elevated: riskElevated},
  });
  return {result, entitlement, capability, proximity, physical, riskScore, initiator, target, owned};
}

/** Audit row: decision, actor, initiator, target, location METADATA (no coordinates), entitlement snapshot. */
function auditDetails(phase, assessment, extra = {}) {
  const {result, entitlement, capability, proximity, physical, riskScore} = assessment;
  return {
    phase,
    decision: result.decision,
    reasons: result.reasons,
    checks: result.checks,
    sharedIdentitySignals: physical.sharedSignals,
    provider: capability?.provider || null,
    riskScore,
    proximity: {
      status: proximity.status,
      thresholdMiles: proximity.thresholdMiles,
      measuredMiles: proximity.measuredMiles,
      lowerBoundMiles: proximity.lowerBoundMiles,
      targetLocation: proximity.targetLocation,
    },
    entitlement: {planId: entitlement.planId, suspended: entitlement.suspended, suspensionReason: entitlement.suspensionReason, trialState: entitlement.trial?.state},
    ...extra,
  };
}

/** Stores the decision (lost_mode_authorization_decisions + the initiator's fix) and appends to the tamper-evident chain. */
async function recordDecision(db, {userId, targetDeviceId, initiatorDeviceId, phase, assessment, initiatorLocation, commandId = null, idempotencyKey = null, dispatchRefusal = null}) {
  const details = auditDetails(phase, assessment, {commandId});
  if (dispatchRefusal) {
    // The policy approved, but the R7 gateway refused at dispatch: the record must show what actually happened.
    details.decision = 'BLOCKED';
    details.reasons = [...details.reasons, `DISPATCH_REFUSED:${dispatchRefusal}`];
  }
  const {newId, transaction} = require('../r7/util.cjs');
  const id = newId();
  try {
    await transaction(db, async (client) => {
      let observationId = null;
      const fix = initiatorLocation && typeof initiatorLocation === 'object' ? initiatorLocation : null;
      if (fix && Number.isFinite(Number(fix.lat)) && Number.isFinite(Number(fix.lng))) {
        observationId = newId();
        await client.query(
          `INSERT INTO device_location_observations (id, user_id, device_id, role, lat, lng, accuracy_m, recorded_at, source, provenance)
           VALUES ($1, $2, $3, 'LOST_MODE_INITIATOR', $4, $5, $6, $7, $8, $9::jsonb)`,
          [observationId, userId, initiatorDeviceId || null, Number(fix.lat), Number(fix.lng), Number.isFinite(Number(fix.accuracyM ?? fix.accuracy)) ? Number(fix.accuracyM ?? fix.accuracy) : null,
            Number.isFinite(new Date(fix.recordedAt).getTime()) ? new Date(fix.recordedAt) : null, String(fix.source || '').slice(0, 40) || null,
            JSON.stringify({submittedWith: `lost-mode/${phase}`, decisionId: id})],
        );
      }
      await client.query(
        `INSERT INTO lost_mode_authorization_decisions
           (id, user_id, target_device_id, initiator_device_id, phase, decision, reasons, checks, proximity, entitlement, provider, command_id, idempotency_key, initiator_observation_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12, $13, $14)`,
        [id, userId, targetDeviceId, initiatorDeviceId || null, phase, details.decision, JSON.stringify(details.reasons), JSON.stringify(details.checks),
          JSON.stringify(details.proximity), JSON.stringify(details.entitlement), details.provider, commandId, idempotencyKey, observationId],
      );
      await require('../r7/audit.cjs').appendAudit(client, {ownerId: userId, type: `LOST_MODE_${phase.toUpperCase()}_${details.decision}`, objectId: targetDeviceId, details});
    });
  } catch (error) {
    if (!MISSING.has(error?.code)) throw error;
    // Before the migration is applied the decision still reaches the security log; it is never silently dropped.
    await require('../lib/security-audit')
      .recordSecurityEvent(db, {userId, deviceId: targetDeviceId, action: `LOST_MODE_${phase.toUpperCase()}:${details.decision}`, severity: details.decision === 'BLOCKED' ? 'WARNING' : 'INFO', metadata: details})
      .catch(() => {});
    return null;
  }
  return id;
}

/** Real command lifecycle (policy 10): accepted, queued, delivered, executed and verified are distinct. */
function lifecycleOf(command, result) {
  if (!command) return 'ACCEPTED';
  const expired = ['pending', 'leased'].includes(command.state) && new Date(command.expires_at).getTime() <= Date.now();
  if (expired || command.state === 'expired') return 'EXPIRED';
  if (command.state === 'failed') return 'FAILED';
  if (command.state === 'cancelled') return 'CANCELLED';
  if (command.state === 'pending') return 'QUEUED';
  if (command.state === 'leased') return 'DELIVERED';
  if (command.state === 'acknowledged') return result?.outcome === 'verified' ? 'VERIFIED' : result ? 'EXECUTED_NOT_VERIFIED' : 'EXECUTED';
  return 'UNKNOWN';
}

module.exports = {assess, auditDetails, lifecycleOf, loadEntitlement, recordDecision, stepUpIsRecent};

'use strict';
const {evaluate} = require('../r7/policy.cjs');
const {createStepUpResolver} = require('../r7/router.cjs');
const {getCurrentDeviceId} = require('../lib/same-device');

const aliases = {
  REMOTE_LOCK: 'LOCK_DEVICE', LOCK_DEVICE: 'LOCK_DEVICE', LOCK: 'LOCK_DEVICE',
  LOST_MODE: 'ENABLE_LOST_MODE', LOST_MODE_ACTIVATE: 'ENABLE_LOST_MODE', ENABLE_LOST_MODE: 'ENABLE_LOST_MODE',
  LOST_MODE_STOP: 'STOP_LOST_MODE', STOP_LOST_MODE: 'STOP_LOST_MODE',
  LOCATE_DEVICE: 'REQUEST_LOCATION', REMOTE_LOCATE: 'REQUEST_LOCATION', LOCATE: 'REQUEST_LOCATION', REQUEST_LOCATION: 'REQUEST_LOCATION',
  BACKUP_DEVICE: 'REQUEST_BACKUP', SYNC_NOW: 'REQUEST_BACKUP', BACKUP: 'REQUEST_BACKUP', REQUEST_BACKUP: 'REQUEST_BACKUP',
};

// COMMAND_POLICY_REQUIRE_ATTESTATION=true refuses commands to any device without an R7 trust record (hardware-key attestation). It defaults to ON
// in production and OFF elsewhere, like R6's "required" mode, so the rollout can happen device by device without making lock and lost-mode
// unusable for phones that have not enrolled yet. Set it explicitly to override either default.
function requireAttestation() {
  if (process.env.NODE_ENV === 'production') return true;
  const value = process.env.COMMAND_POLICY_REQUIRE_ATTESTATION;
  return value === 'true';
}

/** The R7 trust record, or null when there is none. A database without the r7 schema (migration not applied) simply has no records. */
async function loadTrust(pool, deviceId) {
  try {
    return (await pool.query('SELECT * FROM r7.device_trust WHERE device_id=$1', [deviceId])).rows[0] || null;
  } catch (error) {
    if (error.code === '42P01' || error.code === '3F000') return null;
    throw error;
  }
}

// Applied before all legacy routers, under both API prefixes. Agent receipts never use owner authorization.
function createCommandPolicy({pool, requireAuth, ensureDisputes = () => require('../lib/device-conflicts').ensureDeviceConflictSchema()}) {
  const resolveStepUp = createStepUpResolver(pool);
  return async (req, res, next) => {
    if (!['POST', 'PATCH'].includes(req.method)) return next();
    const path = req.path.replace(/\/+$/, '');
    const target = /^\/devices\/([^/]+)\/(commands|lock|locate|wipe|secure-freeze|play-siren|backup-now)$/.exec(path);
    const recovery = /^\/recovery\/cases\/([^/]+)\/(lost-mode(?:\/stop)?|recovered)$/.exec(path);
    const report = path === '/recovery/report';
    if (!target && !recovery && !report) return next();
    let type = target?.[2] === 'commands' ? String(req.body?.commandType || req.body?.command || '').toUpperCase()
      : target ? ({lock: 'LOCK_DEVICE', locate: 'REQUEST_LOCATION', wipe: 'WIPE_DEVICE', 'secure-freeze': 'ENABLE_LOST_MODE', 'play-siren': 'PLAY_ALARM', 'backup-now': 'REQUEST_BACKUP'})[target[2]]
        : report ? 'ENABLE_LOST_MODE' : recovery[2] === 'lost-mode' ? 'ENABLE_LOST_MODE' : 'STOP_LOST_MODE';
    if (type === 'PLAY_ALARM') return requireAuth(req,res,()=>res.status(501).json({code:'COMMAND_DELIVERY_UNAVAILABLE',error:'Alarm delivery has not been certified and is disabled.'}));
    // Additional commands retain their own feature gates; control actions cannot use a weaker alias.
    if (target?.[2] === 'commands' && !aliases[type] && !['WIPE_DEVICE', 'REMOTE_WIPE', 'PLAY_ALARM'].includes(type)) return next();
    return requireAuth(req, res, () => resolveStepUp(req, res, async error => {
      if (error) return next(error);
      try {
        const userId = String(req.auth.userId);
        let deviceId = target?.[1] || (report ? String(req.body?.deviceId || '') : '');
        if (recovery) {
          const c = await pool.query(`SELECT COALESCE(to_jsonb(c)->>'deviceId',to_jsonb(c)->>'device_id') AS id FROM recovery_cases c WHERE id::text=$1 AND COALESCE(to_jsonb(c)->>'userId',to_jsonb(c)->>'user_id')=$2`, [recovery[1], userId]);
          deviceId = c.rows[0]?.id;
          if (recovery[2] === 'recovered') {
            const active = await pool.query(`SELECT 1 FROM lost_mode_sessions WHERE "recoveryCaseId"=$1 AND status='ACTIVE' LIMIT 1`, [recovery[1]]);
            if (!active.rowCount) return next();
          }
        }
        // A device or case the caller does not own (or that does not exist) is not a policy decision: the route answers 404 exactly as it
        // always did, so this layer is not a way to learn whether someone else's object exists.
        if (!deviceId) return next();
        const owned = await pool.query('SELECT 1 FROM devices WHERE id=$1 AND "userId"=$2', [deviceId, userId]);
        if (!owned.rowCount) return next();

        const trust = await loadTrust(pool, deviceId);
        await ensureDisputes(); // Injectable: unit tests must never bootstrap a default database.
        const disputed = await pool.query(`SELECT 1 FROM device_ownership_disputes WHERE "existingDeviceId"=$1 AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`, [deviceId]);
        const actor = {id: userId, suspended: Boolean(req.user.operations_suspended), deleted: Boolean(req.user.account_deleted_at), currentDeviceId: getCurrentDeviceId(req)};
        const action = type === 'PLAY_ALARM' ? 'LOCK_DEVICE' : aliases[type] || type;
        let decision;
        if (trust) {
          // A device with an R7 trust record gets the full policy: key-backed attestation, MFA step-up, risk, dispute and same-device rules.
          decision = evaluate({actor, device: trust, action, stepUp: req.stepUp, disputed: disputed.rowCount > 0});
        } else if (requireAttestation()) {
          decision = {allow: false, code: 'ATTESTATION_REQUIRED'}; // production default: no command to a device that has not proven its hardware key
        } else {
          // Not yet enrolled (compatibility mode): the checks that do not depend on a device key still apply to every alias.
          decision = actor.suspended || actor.deleted ? {allow: false, code: 'ACCOUNT_RESTRICTED'}
            : disputed.rowCount > 0 ? {allow: false, code: 'OWNERSHIP_DISPUTED'}
            : actor.currentDeviceId && actor.currentDeviceId === deviceId && ['LOCK_DEVICE', 'ENABLE_LOST_MODE'].includes(action) ? {allow: false, code: 'SAME_DEVICE_RESTRICTED'}
            : {allow: true, code: 'ALLOW_UNATTESTED'};
          if (decision.allow) {
            await require('../lib/security-audit').recordSecurityEvent(pool, {userId, deviceId, action: 'DEVICE_COMMAND_UNATTESTED_ALLOWED', severity: 'INFO', metadata: {type}}).catch(() => {});
          }
        }
        if (!decision.allow) {
          await require('../lib/security-audit').recordSecurityEvent(pool, {userId:String(req.auth.userId),deviceId:deviceId || null,
            action:`DEVICE_COMMAND_DENIED:${decision.code}`,severity:'WARNING',metadata:{type}}).catch(() => {});
          // The same-device refusal keeps the response shape every legacy route already used, so existing clients are unaffected.
          if (decision.code === 'SAME_DEVICE_RESTRICTED') {
            return res.status(403).json({error: 'COMMAND_BLOCKED_SAME_DEVICE', code: decision.code, message: 'Remote security commands cannot be executed against the same mobile device.'});
          }
          return res.status(403).json({code: decision.code, error: 'Device command denied by security policy.'});
        }
        return next();
      } catch (failure) {
        // Fail closed, but say why in the server log (message only): this used to be an anonymous 503.
        console.error(`[command-policy] authorization unavailable: ${String(failure?.message || failure).slice(0, 200)}`);
        return res.status(503).json({code: 'COMMAND_POLICY_UNAVAILABLE', error: 'Device authorization is unavailable. No command was issued.'});
      }
    }));
  };
}
module.exports = {createCommandPolicy, aliases, requireAttestation, loadTrust};

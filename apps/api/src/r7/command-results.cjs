'use strict';
const { httpError, transaction, sha256, stable } = require('./util.cjs');
const { appendAudit } = require('./audit.cjs');

/**
 * Signed execution evidence for LOCK_DEVICE.
 *
 * The device agent calls DevicePolicyManager.lockNow() and then reports what Android itself says: which management mode the agent
 * runs in, whether the admin is active, whether a secure lock credential exists (lockNow only turns the screen off without one) and
 * whether Android reports the device locked afterwards. The request is signed by the device's hardware-attested key (R6), so the report
 * is bound to that device. The server does not take the agent's word for the verdict: it applies the rules below to the evidence.
 *
 * Verified means "an attested device reports that Android locked it with a secure credential". It does not claim more than that.
 */
const LOCK_METHOD = 'DevicePolicyManager.lockNow';
const MODES = new Set(['DEVICE_OWNER', 'DEVICE_ADMIN', 'PROFILE_OWNER']);
const MAX_EVIDENCE_AGE_MS = 2 * 60 * 1000;
const ACK_SKEW_MS = 30 * 1000;

function cleanLockEvidence(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'BAD_EVIDENCE', 'Evidence must be an object');
  const allowed = new Set(['method', 'managementMode', 'adminActive', 'deviceSecure', 'deviceLockedAfter', 'observedAt']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw httpError(400, 'BAD_EVIDENCE', `Unsupported evidence field: ${key}`);
  if (input.method !== LOCK_METHOD) throw httpError(400, 'BAD_EVIDENCE', 'Unsupported lock method');
  if (!MODES.has(input.managementMode)) throw httpError(400, 'BAD_EVIDENCE', 'Unsupported management mode');
  for (const key of ['adminActive', 'deviceSecure', 'deviceLockedAfter']) if (typeof input[key] !== 'boolean') throw httpError(400, 'BAD_EVIDENCE', `${key} must be true or false`);
  const observed = Date.parse(input.observedAt);
  if (typeof input.observedAt !== 'string' || !Number.isFinite(observed)) throw httpError(400, 'BAD_EVIDENCE', 'observedAt must be a timestamp');
  return { method: input.method, managementMode: input.managementMode, adminActive: input.adminActive, deviceSecure: input.deviceSecure, deviceLockedAfter: input.deviceLockedAfter, observedAt: new Date(observed).toISOString() };
}

/** The server's verdict. Every reason it cannot verify is returned, so the owner is told why. */
function judgeLockEvidence(evidence, { acknowledgedAt, now = Date.now() }) {
  const reasons = [];
  if (evidence.managementMode === 'PROFILE_OWNER') reasons.push('The agent manages only a work profile, so only the work profile can be locked.');
  if (!evidence.adminActive) reasons.push('The device administrator is not active.');
  if (!evidence.deviceSecure) reasons.push('The device has no secure lock credential, so lockNow only turns the screen off.');
  if (!evidence.deviceLockedAfter) reasons.push('Android did not report the device as locked after the command.');
  const observed = Date.parse(evidence.observedAt);
  if (observed > now + ACK_SKEW_MS || now - observed > MAX_EVIDENCE_AGE_MS) reasons.push('The evidence is not recent.');
  if (acknowledgedAt && observed < new Date(acknowledgedAt).getTime() - ACK_SKEW_MS) reasons.push('The evidence was observed before the command was acknowledged.');
  return { verified: reasons.length === 0, reasons };
}

// The caller (the R6 signed-agent middleware) has already verified the device key and the request signature.
async function recordCommandResult({ pool, deviceId, commandId, evidence, verifiedKeyId, now = Date.now() }) {
  if (typeof verifiedKeyId !== 'string' || !verifiedKeyId) throw httpError(403, 'ATTESTATION_REQUIRED', 'Unverified device');
  const clean = cleanLockEvidence(evidence);
  return transaction(pool, async (c) => {
    const row = (await c.query('SELECT * FROM r7.commands WHERE id=$1 AND device_id=$2 FOR UPDATE', [commandId, deviceId])).rows[0];
    if (!row) throw httpError(404, 'NOT_FOUND');
    if (row.action === 'LOCK_DEVICE') throw httpError(410, 'MDM_COMMAND_REQUIRED', 'Lock outcomes are recorded only in the tenant MDM ledger');
    const hash = sha256(stable(clean));
    const existing = (await c.query('SELECT outcome,reasons,evidence_hash FROM r7.command_results WHERE command_id=$1', [commandId])).rows[0];
    if (existing) {
      if (existing.evidence_hash !== hash) throw httpError(409, 'RESULT_CONFLICT', 'A different result was already recorded');
      return { outcome: existing.outcome, reasons: existing.reasons, duplicate: true };
    }
    if (row.state !== 'acknowledged') throw httpError(409, 'COMMAND_NOT_ACKNOWLEDGED', 'Acknowledge the command before reporting its result');
    const verdict = judgeLockEvidence(clean, { acknowledgedAt: row.acknowledged_at, now });
    const outcome = verdict.verified ? 'verified' : 'not_verified';
    await c.query('INSERT INTO r7.command_results(command_id,device_id,outcome,reasons,evidence,evidence_hash,verified_key_id) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)',
      [commandId, deviceId, outcome, JSON.stringify(verdict.reasons), JSON.stringify(clean), hash, verifiedKeyId]);
    await appendAudit(c, { ownerId: row.owner_id, type: verdict.verified ? 'COMMAND_RESULT_VERIFIED' : 'COMMAND_RESULT_NOT_VERIFIED', objectId: commandId, details: { deviceId, verifiedKeyId, reasons: verdict.reasons } });
    return { outcome, reasons: verdict.reasons, duplicate: false };
  });
}

module.exports = { recordCommandResult, cleanLockEvidence, judgeLockEvidence, LOCK_METHOD, MAX_EVIDENCE_AGE_MS };

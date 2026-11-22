'use strict';
// Gate for every police-report endpoint. The report holds the owner's personal data and device identifiers, so it is produced only:
//   1. for the authenticated owner of the case (anyone else gets 404, never a hint that the case exists),
//   2. after a recent step-up (MFA-level on MFA accounts),
//   3. for a device whose ownership is verified,
//   4. after the owner explicitly attested to the statement below within the last 24 hours.
// The attestation (with a hash of the exact statement) and each report access are written to the audit log.
const crypto = require('node:crypto');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {requireRecentAuthentication} = require('./recent-auth');

const ATTESTATION_VERSION = 'v1';
const ATTESTATION_STATEMENT =
  'I am the owner of this device and the account holder named in this report. The information I provided is true and complete ' +
  'to the best of my knowledge, and I understand it may be shared with law enforcement.';
const ATTESTATION_STATEMENT_SHA256 = crypto.createHash('sha256').update(ATTESTATION_STATEMENT).digest('hex');
const ATTESTATION_VALID_MS = 24 * 60 * 60 * 1000;

async function loadOwnedCase(caseId, userId) {
  const result = await pool.query(
    `SELECT rc.id, rc."deviceId", COALESCE(d.trust_status, '') AS trust_status
       FROM recovery_cases rc
       LEFT JOIN devices d ON d.id = rc."deviceId"
      WHERE rc.id = $1 AND rc."userId"::text = $2
      LIMIT 1`,
    [String(caseId), String(userId)]
  );
  return result.rows[0] || null;
}

function audit(userId, deviceId, action, severity, metadata) {
  return pool.query(
    `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata, "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())`,
    [crypto.randomUUID(), String(userId), deviceId || null, action, severity, JSON.stringify(metadata)]
  );
}

async function latestAttestation(userId, caseId) {
  const result = await pool.query(
    `SELECT "createdAt" FROM device_audit_logs
      WHERE "userId" = $1 AND action = 'POLICE_REPORT_OWNER_ATTESTED' AND metadata->>'caseId' = $2
        AND metadata->>'statementSha256' = $3 AND "createdAt" > NOW() - ($4 * INTERVAL '1 millisecond')
      ORDER BY "createdAt" DESC LIMIT 1`,
    [String(userId), String(caseId), ATTESTATION_STATEMENT_SHA256, ATTESTATION_VALID_MS]
  );
  return result.rows[0] || null;
}

const isVerified = owned => String(owned.trust_status).toLowerCase() === 'verified';

async function ownershipAndAttestationGate(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'no-store'); // personal data: never cached by browsers or proxies
    const owned = await loadOwnedCase(req.params.caseId, req.auth.userId);
    if (!owned) return res.status(404).json({error: 'Recovery case not found'});
    if (!isVerified(owned)) {
      return res.status(409).json({code: 'OWNERSHIP_NOT_VERIFIED', error: 'Device ownership must be verified before a police report can be produced.'});
    }
    const attestation = await latestAttestation(req.auth.userId, owned.id);
    if (!attestation) {
      return res.status(409).json({
        code: 'ATTESTATION_REQUIRED',
        error: 'Confirm the ownership statement before generating the report.',
        statementVersion: ATTESTATION_VERSION,
      });
    }
    await audit(req.auth.userId, owned.deviceId, 'POLICE_REPORT_ACCESSED', 'INFO', {
      caseId: String(owned.id),
      endpoint: `${req.method} ${req.baseUrl}${req.route?.path || ''}`,
      attestedAt: attestation.createdAt,
      ip: req.ip || null,
    });
    next();
  } catch (error) {
    next(error); // fail closed: nothing is generated when the gate cannot decide
  }
}

/** Middleware chain to put in front of every police-report handler. */
const policeReportGate = [requireAuth, requireRecentAuthentication, ownershipAndAttestationGate];

module.exports = {
  ATTESTATION_STATEMENT_SHA256,
  ATTESTATION_VALID_MS,
  ATTESTATION_VERSION,
  audit,
  isVerified,
  loadOwnedCase,
  policeReportGate,
};

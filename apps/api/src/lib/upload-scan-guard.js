'use strict';
// Shared malware gate for upload routes. Same behavior as secure-files: infected -> 422, scanner failure -> 503 (fail closed),
// clean or scanning disabled -> allowed. The signature name is audited but never returned to the client.
const {randomUUID} = require('crypto');
const {scanForUpload} = require('./malware-scan');

async function audit(pool, userId, scan, req, details) {
  try {
    await pool.query(
      `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1, $2, NULL, $3, $4, $5::jsonb)`,
      [
        randomUUID(),
        String(userId || ''),
        scan.code === 'MALWARE_DETECTED' ? 'UPLOAD_BLOCKED_MALWARE' : 'UPLOAD_REFUSED_SCAN_UNAVAILABLE',
        scan.code === 'MALWARE_DETECTED' ? 'CRITICAL' : 'WARNING',
        JSON.stringify({signature: scan.signature, reason: scan.reason, route: details.route, mime: details.mime, sizeBytes: details.sizeBytes, ip: String(req.ip || '')}),
      ],
    );
  } catch {
    // Best effort: the refusal must not depend on the audit write.
  }
}

/**
 * Scans `buffer`. Returns true when the upload may proceed. When it must be refused, the response has already been sent
 * and false is returned (the caller must return immediately).
 */
async function allowUpload({buffer, userId, req, res, pool, route, mime}) {
  const scan = await scanForUpload(buffer);
  if (scan.action === 'allow') return true;
  await audit(pool, userId, scan, req, {route, mime, sizeBytes: buffer.length});
  res.status(scan.status).json({error: scan.error, code: scan.code});
  return false;
}

module.exports = {allowUpload};

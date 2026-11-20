const { Router } = require('express');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { pool } = require('../db');
const { renderPoliceRecoveryReport } = require('./police-report-renderer');
const { requireAuth } = require('../middleware/auth');

const router = Router();

// Authenticated, and the case must belong to the caller. (Previously the case was fetched by id alone and the report
// contained the owner's contact details, government-id digits, IMEI and location history.)
router.get('/recovery-cases/:caseId/police-report', requireAuth, async (req, res) => {
  try {
    const { caseId } = req.params;
    const data = await loadPoliceReportData(caseId, String(req.auth.userId));
    if (!data) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const verificationUrl = `https://isavecloud.com/verify/${data.verificationId}`;
    const hash = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const qrDataUrl = await QRCode.toDataURL(verificationUrl, { margin: 1, width: 240 });
    const qrBuffer = Buffer.from(qrDataUrl.split(',')[1], 'base64');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="police-report-${String(caseId).replace(/[^A-Za-z0-9_-]/g, '')}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', margin: 18, bufferPages: true });
    doc.pipe(res);

    renderPoliceRecoveryReport({
      doc,
      data,
      hash,
      qrBuffer,
      verificationUrl,
    });

    doc.end();
  } catch (error) {
    // No internal error text for clients; headers may already be sent if rendering failed mid-stream.
    console.error('Police report generation failed:', error?.message || error);
    if (!res.headersSent) res.status(500).json({ error: 'Unable to generate police report PDF' });
    else res.end();
  }
});

async function loadPoliceReportData(caseId, userId) {
  // Ownership first, as its own minimal query: it must not depend on the wide join below (which references many optional
  // user/device columns) and a non-owner must get the same answer whether or not those columns exist.
  const owned = await pool.query('SELECT 1 FROM recovery_cases WHERE id = $1 AND "userId" = $2', [caseId, userId]);
  if (!owned.rowCount) return null;

  const recoveryCase = await pool.query(
    `
    SELECT
      rc.*,
      COALESCE(u.full_name, u.name, 'N/A') AS owner_full_name,
      COALESCE(u.account_id, u.id::text, 'N/A') AS owner_account_id,
      COALESCE(u.email, 'N/A') AS owner_email,
      COALESCE(u.phone, 'N/A') AS owner_phone,
      COALESCE(u.address, 'N/A') AS owner_address,
      COALESCE(u.emergency_contact, 'N/A') AS emergency_contact,
      COALESCE(u.government_id_type, 'N/A') AS government_id_type,
      COALESCE(u.government_id_last4, 'N/A') AS government_id_last4,
      COALESCE(d.name, 'Unknown Device') AS device_name,
      COALESCE(d.model, 'N/A') AS model,
      COALESCE(d.imei, 'N/A') AS imei,
      COALESCE(d.serial_number, d."serialNumber", 'N/A') AS serial_number,
      COALESCE(d.device_id, d.id::text) AS device_identifier,
      COALESCE(d.os_version, d.platform, 'N/A') AS os_version,
      COALESCE(d.color, 'N/A') AS color,
      COALESCE(d.storage_capacity, d.storage_total_gb::text, 'N/A') AS storage_capacity,
      COALESCE(d.carrier, 'N/A') AS carrier,
      COALESCE(d.find_my_enabled, d.monitoring_enabled, false) AS find_my_enabled,
      COALESCE(d.activation_lock, d.factory_reset_protection_enabled, false) AS activation_lock
    FROM recovery_cases rc
    LEFT JOIN users u ON u.id = rc."userId"
    LEFT JOIN devices d ON d.id = rc."deviceId"
    WHERE rc.id = $1 AND rc."userId" = $2
    LIMIT 1
    `,
    [caseId, userId]
  );

  if (!recoveryCase.rows[0]) {
    return null;
  }

  const caseRef = recoveryCase.rows[0];
  const caseKey = caseRef.case_id || caseRef.id;

  const [evidence, locations, commands, backups, attachments, custody] = await Promise.all([
    pool.query('SELECT * FROM evidence_events WHERE case_id = $1 ORDER BY created_at ASC', [caseKey]).catch(() => pool.query('SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at ASC', [caseRef.id])),
    pool.query('SELECT * FROM location_points WHERE case_id = $1 ORDER BY created_at ASC', [caseKey]).catch(() => pool.query('SELECT * FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at ASC', [caseRef.id])),
    pool.query('SELECT * FROM recovery_commands WHERE case_id = $1 ORDER BY created_at ASC', [caseKey]).catch(() => pool.query('SELECT * FROM device_commands WHERE device_id = $1 OR "deviceId" = $1 ORDER BY issued_at ASC', [caseRef.device_id || caseRef.deviceId])),
    pool.query('SELECT * FROM backup_snapshots WHERE case_id = $1 ORDER BY created_at DESC', [caseKey]).catch(() => pool.query('SELECT * FROM device_backups WHERE device_id = $1 OR "deviceId" = $1 ORDER BY created_at DESC', [caseRef.device_id || caseRef.deviceId])),
    pool.query(`SELECT * FROM secure_files WHERE case_id = $1 OR (user_id = $2 AND folder IN ('Ownership Proof','Evidence','Insurance','Reports','Backups')) ORDER BY created_at DESC`, [caseKey, userId]).catch(() => pool.query(`SELECT * FROM secure_files WHERE folder IN ('Ownership Proof','Evidence','Insurance','Reports','Backups') ORDER BY created_at DESC`)),
    pool.query('SELECT * FROM chain_of_custody WHERE case_id = $1 ORDER BY created_at ASC', [caseKey]).catch(() => ({ rows: [] })),
  ]);

  return {
    reportId: `POL-${caseKey}`,
    verificationId: `VER-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    generatedAt: new Date(),
    case: caseRef,
    evidence: evidence.rows,
    locations: locations.rows,
    commands: commands.rows,
    backups: backups.rows,
    attachments: attachments.rows,
    custody: custody.rows,
  };
}

module.exports = router;

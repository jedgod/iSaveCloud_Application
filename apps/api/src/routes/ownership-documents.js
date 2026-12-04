const {Router} = require('express');
const crypto = require('crypto');
const fs = require('fs/promises');
const multer = require('multer');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {publishUserEvent} = require('./events');
const {
  MAX_FILE_BYTES,
  ensureOwnershipDocumentSchema,
  extractOwnershipMetadata,
  inspectOwnershipFile,
  insertDocumentAudit,
  insertVerificationEvent,
  ownershipStoragePath,
  persistOwnershipDocument,
  registrationStatusForEvidence,
  validateConfirmedMetadata,
} = require('../services/ownership-documents');

const {requireRecentAuthentication} = require('../lib/recent-auth');
const {hasPermission} = require('../security/operations-permissions');
const {decodeLegacyBase64, decryptIdentifier, normalizeIdentifier} = require('../lib/device-identifiers');
const {allowUpload} = require('../lib/upload-scan-guard');
const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: MAX_FILE_BYTES, files: 1},
});
const DOCUMENT_TYPES = new Set(['PURCHASE_RECEIPT', 'INVOICE', 'WARRANTY_CARD', 'DEVICE_BOX', 'DEVICE_PHOTO']);

router.use(requireAuth);

router.post('/ownership-documents/extract', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({error: 'Document file is required.'});
    if (!(await allowUpload({buffer: req.file.buffer, userId: req.auth.userId, req, res, pool, route: 'ownership-documents/extract', mime: req.file.mimetype}))) return;
    const inspected = await inspectOwnershipFile(req.file.buffer, req.file.mimetype);
    const extracted = await extractOwnershipMetadata(req.file.buffer, inspected.mimeType);
    res.json({
      extractionStatus: extracted.extractionStatus,
      mimeType: inspected.mimeType,
      suggestedMetadata: extracted.metadata,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({error: error.message || 'Unable to extract document fields.'});
  }
});

router.post('/devices/:deviceId/ownership-documents', upload.single('file'), async (req, res) => {
  const client = await pool.connect();
  try {
    if (!req.file) return res.status(400).json({error: 'Document file is required.'});
    if (!(await allowUpload({buffer: req.file.buffer, userId: req.auth.userId, req, res, pool, route: 'ownership-documents', mime: req.file.mimetype}))) return;
    const document = parseDocument(req.body);
    const userId = String(req.auth.userId);
    await ensureOwnershipDocumentSchema(client);
    const deviceResult = await client.query(
      'SELECT id, "serialNumber", imei, serial_number_encrypted, imei_encrypted, registration_metadata FROM devices WHERE id = $1 AND "userId" = $2',
      [req.params.deviceId, userId],
    );
    if (!deviceResult.rowCount) return res.status(404).json({error: 'Device not found.'});
    // The identifiers on record for this device, so a document that shows the same serial number / IMEI scores higher (and one that shows a different one does not).
    // Values are only compared here; they are never returned.
    const row = deviceResult.rows[0];
    const meta = row.registration_metadata || {};
    const deviceIdentifiers = [
      row.serialNumber, row.imei,
      decryptIdentifier(row.serial_number_encrypted) || decodeLegacyBase64(row.serial_number_encrypted),
      decryptIdentifier(row.imei_encrypted) || decodeLegacyBase64(row.imei_encrypted),
      decryptIdentifier(meta.serialNumberEncrypted), decryptIdentifier(meta.imei1Encrypted), decryptIdentifier(meta.imei2Encrypted),
    ].filter(Boolean);

    await client.query('BEGIN');
    const saved = await persistOwnershipDocument(client, {
      deviceId: req.params.deviceId,
      document,
      file: req.file,
      userId,
      deviceIdentifiers,
    });
    await client.query('COMMIT');
    const shown = normalizeIdentifier(document.metadata?.deviceIdentifier);
    const identifierMatch = !shown ? 'NOT_PROVIDED' : !deviceIdentifiers.length ? 'NOTHING_ON_RECORD' : deviceIdentifiers.some(value => normalizeIdentifier(value) === shown) ? 'MATCH' : 'NO_MATCH';
    publishUserEvent(userId, 'ownership.document.created', {
      deviceId: req.params.deviceId,
      documentId: saved.id,
    });
    res.status(201).json({...toPublicDocument(saved), identifierMatch});
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(error.statusCode || 500).json({error: error.message || 'Unable to store ownership document.'});
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/ownership-documents', async (req, res) => {
  try {
    await ensureOwnershipDocumentSchema(pool);
    const owned = await pool.query('SELECT 1 FROM devices WHERE id = $1 AND "userId" = $2', [req.params.deviceId, String(req.auth.userId)]);
    if (!owned.rowCount) return res.status(404).json({error: 'Device not found.'});
    const result = await pool.query(
      `SELECT od.*, odm.extracted_metadata AS metadata_extracted,
        odm.confirmed_metadata AS metadata_confirmed, odm.user_confirmed,
        odm.confirmed_at AS metadata_confirmed_at, odm.ocr_confidence
       FROM ownership_documents od
       LEFT JOIN ownership_document_metadata odm ON odm."documentId" = od.id
       JOIN devices d ON d.id = od."deviceId"
       WHERE od."deviceId" = $1 AND d."userId" = $2 AND od.deleted_at IS NULL
       ORDER BY od."createdAt" DESC`,
      [req.params.deviceId, String(req.auth.userId)],
    );
    res.json({documents: result.rows.map(toPublicDocument)});
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to load ownership documents.'});
  }
});

router.get('/devices/:deviceId/ownership-evidence', async (req, res) => {
  try {
    await ensureOwnershipDocumentSchema(pool);
    const device = await pool.query(
      'SELECT id FROM devices WHERE id = $1 AND "userId" = $2',
      [req.params.deviceId, String(req.auth.userId)],
    );
    if (!device.rowCount) return res.status(404).json({error: 'Device not found.'});
    const result = await pool.query(
      `SELECT id, "deviceId", "documentId", event_type, metadata_json, created_at
       FROM ownership_verification_events
       WHERE "deviceId" = $1 AND "userId" = $2
       ORDER BY created_at DESC`,
      [req.params.deviceId, String(req.auth.userId)],
    );
    res.json({
      events: result.rows.map(row => ({
        id: row.id,
        deviceId: row.deviceId,
        documentId: row.documentId || null,
        eventType: row.event_type,
        metadata: row.metadata_json || {},
        createdAt: row.created_at,
      })),
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to load ownership evidence.'});
  }
});

router.patch('/ownership-documents/:documentId/confirm', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureOwnershipDocumentSchema(client);
    const existing = await client.query(
      'SELECT * FROM ownership_documents WHERE id = $1 AND "userId" = $2',
      [req.params.documentId, String(req.auth.userId)],
    );
    if (!existing.rowCount) return res.status(404).json({error: 'Ownership document not found.'});
    await client.query('BEGIN');
    const metadata = validateConfirmedMetadata(existing.rows[0].document_type, req.body?.metadata);
    await client.query(
      `INSERT INTO ownership_document_metadata (
        "documentId", confirmed_metadata, user_confirmed, confirmed_at, updated_at
      ) VALUES ($1,$2::jsonb,TRUE,NOW(),NOW())
      ON CONFLICT ("documentId") DO UPDATE SET confirmed_metadata = EXCLUDED.confirmed_metadata,
        user_confirmed = TRUE, confirmed_at = NOW(), updated_at = NOW()`,
      [req.params.documentId, JSON.stringify(metadata)],
    );
    const result = await client.query(
      `UPDATE ownership_documents SET confirmed_metadata = $1::jsonb, "confirmedAt" = NOW(),
       status = 'PENDING_REVIEW', verification_status = 'PENDING_REVIEW', "updatedAt" = NOW()
       WHERE id = $2 RETURNING *`,
      [JSON.stringify(metadata), req.params.documentId],
    );
    await insertDocumentAudit(client, {
      action: 'OCR_USER_CONFIRMED',
      details: metadata,
      documentId: req.params.documentId,
      userId: String(req.auth.userId),
    });
    await insertVerificationEvent(client, {
      documentId: req.params.documentId,
      deviceId: existing.rows[0].deviceId,
      eventType: 'OCR_USER_CONFIRMED',
      userId: String(req.auth.userId),
    });
    await insertVerificationEvent(client, {
      documentId: req.params.documentId,
      deviceId: existing.rows[0].deviceId,
      eventType: 'DOCUMENT_PENDING_REVIEW',
      userId: String(req.auth.userId),
    });
    await client.query('COMMIT');
    res.json({
      confirmed: true,
      document: toPublicDocument(result.rows[0]),
      message: 'Document submitted for ownership verification.',
      verificationStatus: 'PENDING_REVIEW',
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(error.statusCode || 500).json({error: error.message || 'Unable to confirm metadata.'});
  } finally {
    client.release();
  }
});

router.get('/ownership-documents/:documentId/audit', async (req, res) => {
  try {
    await ensureOwnershipDocumentSchema(pool);
    const owned = await pool.query('SELECT 1 FROM ownership_documents WHERE id = $1 AND "userId" = $2', [req.params.documentId, String(req.auth.userId)]);
    if (!owned.rowCount) return res.status(404).json({error: 'Ownership document not found.'});
    const result = await pool.query(
      `SELECT e.id, e.event_type AS action, e.metadata_json AS details, e.created_at AS "createdAt"
       FROM ownership_verification_events e
       JOIN ownership_documents d ON d.id = e."documentId"
       WHERE e."documentId" = $1 AND d."userId" = $2 ORDER BY e.created_at DESC`,
      [req.params.documentId, String(req.auth.userId)],
    );
    res.json({events: result.rows});
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to load document history.'});
  }
});

router.get('/ownership-documents/:documentId/download', async (req, res) => {
  try {
    await ensureOwnershipDocumentSchema(pool);
    const result = await pool.query(
      `SELECT original_file_name, storage_key, mime_type FROM ownership_documents
        WHERE id = $1 AND "userId" = $2 AND deleted_at IS NULL`,
      [req.params.documentId, String(req.auth.userId)],
    );
    if (!result.rowCount) return res.status(404).json({error: 'Ownership document not found.'});
    const document = result.rows[0];
    res.type(document.mime_type);
    res.download(ownershipStoragePath(document.storage_key), document.original_file_name);
  } catch (error) {
    res.status(error.statusCode || 500).json({error: error.message || 'Unable to download document.'});
  }
});

router.get('/ownership-documents/:documentId/download-url', async (req, res) => {
  try {
    await ensureOwnershipDocumentSchema(pool);
    const result = await pool.query(
      `SELECT id, "deviceId" FROM ownership_documents
       WHERE id = $1 AND "userId" = $2 AND deleted_at IS NULL`,
      [req.params.documentId, String(req.auth.userId)],
    );
    if (!result.rowCount) return res.status(404).json({error: 'Ownership document not found.'});
    await insertVerificationEvent(pool, {
      documentId: req.params.documentId,
      deviceId: result.rows[0].deviceId,
      eventType: 'OWNERSHIP_DOCUMENT_DOWNLOAD_AUTHORIZED',
      userId: String(req.auth.userId),
      metadata: {transport: 'authenticated-owner-route'},
    });
    res.json({
      url: `/api/ownership-documents/${encodeURIComponent(req.params.documentId)}/download`,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to authorize document download.'});
  }
});

router.delete('/ownership-documents/:documentId', requireRecentAuthentication,  async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureOwnershipDocumentSchema(client);
    const result = await client.query(
      `UPDATE ownership_documents SET deleted_at = NOW(), "updatedAt" = NOW()
       WHERE id = $1 AND "userId" = $2 AND deleted_at IS NULL RETURNING *`,
      [req.params.documentId, String(req.auth.userId)],
    );
    if (!result.rowCount) return res.status(404).json({error: 'Ownership document not found.'});
    await insertDocumentAudit(client, {
      action: 'DOCUMENT_REMOVED',
      documentId: req.params.documentId,
      userId: String(req.auth.userId),
    });
    await fs.unlink(ownershipStoragePath(result.rows[0].storage_key)).catch(() => undefined);
    res.status(204).end();
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to remove document.'});
  } finally {
    client.release();
  }
});

router.patch('/ownership-documents/:documentId/review', requireOwnershipReviewer, async (req, res) => {
  const decisions = {
    APPROVE: 'VERIFIED',
    REJECT: 'REJECTED',
    REQUEST_MORE_INFORMATION: 'NEEDS_MORE_INFORMATION',
    SUSPEND: 'NEEDS_MORE_INFORMATION',
  };
  const decision = String(req.body?.decision || '').toUpperCase();
  const verificationStatus = decisions[decision];
  const reason = String(req.body?.reason || '').trim();
  if (!verificationStatus) return res.status(400).json({error: 'Invalid review decision.'});
  if (decision !== 'APPROVE' && !reason) return res.status(400).json({error: 'A review reason is required.'});

  const client = await pool.connect();
  try {
    await ensureOwnershipDocumentSchema(client);
    await client.query('BEGIN');
    const existing = await client.query('SELECT * FROM ownership_documents WHERE id = $1 AND deleted_at IS NULL', [req.params.documentId]);
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({error: 'Ownership document not found.'});
    }
    const document = existing.rows[0];
    if (String(document.userId) === String(req.auth.userId)) {
      await client.query('ROLLBACK');
      return res.status(403).json({error: 'You cannot review your own ownership document.'});
    }
    await insertVerificationEvent(client, {
      documentId: document.id,
      deviceId: document.deviceId,
      eventType: 'STAFF_REVIEW_STARTED',
      userId: document.userId,
      metadata: {reviewedBy: String(req.auth.userId)},
    });
    const result = await client.query(
      `UPDATE ownership_documents SET verification_status = $1, status = $1,
       reviewed_by = $2, reviewed_at = NOW(), rejection_reason = $3, "updatedAt" = NOW()
       WHERE id = $4 RETURNING *`,
      [verificationStatus, String(req.auth.userId), reason || null, document.id],
    );
    const documentEvent = verificationStatus === 'VERIFIED' ? 'DOCUMENT_VERIFIED' : verificationStatus === 'REJECTED' ? 'DOCUMENT_REJECTED' : null;
    if (documentEvent) {
      await insertVerificationEvent(client, {
        documentId: document.id,
        deviceId: document.deviceId,
        eventType: documentEvent,
        userId: document.userId,
        metadata: {decision, reason, reviewedBy: String(req.auth.userId)},
      });
    }
    await insertVerificationEvent(client, {
      documentId: document.id,
      deviceId: document.deviceId,
      eventType: 'STAFF_DECISION',
      userId: document.userId,
      metadata: {decision, reason, verificationStatus},
    });
    await updateDeviceVerification(client, document.deviceId, document.userId);
    if (decision === 'SUSPEND') {
      await client.query('UPDATE devices SET trust_status = $1 WHERE id = $2', ['suspended', document.deviceId]);
    }
    await client.query('COMMIT');
    publishUserEvent(document.userId, 'ownership.document.updated', {
      deviceId: document.deviceId,
      documentId: document.id,
    });
    res.json(toPublicDocument(result.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(500).json({error: error.message || 'Unable to review ownership document.'});
  } finally {
    client.release();
  }
});

router.patch('/ownership-identifiers/:evidenceId/review', requireOwnershipReviewer, async (req, res) => {
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!['VERIFY', 'REJECT'].includes(decision)) {
    return res.status(400).json({error: 'Decision must be VERIFY or REJECT.'});
  }
  const client = await pool.connect();
  try {
    await ensureOwnershipDocumentSchema(client);
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE ownership_identifier_evidence SET evidence_status = $1, "updatedAt" = NOW()
       WHERE id = $2 RETURNING id, "userId", "deviceId", identifier_type, evidence_status`,
      [decision === 'VERIFY' ? 'STAFF_VERIFIED' : 'REJECTED', req.params.evidenceId],
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({error: 'Identifier evidence not found.'});
    }
    const evidence = result.rows[0];
    await insertVerificationEvent(client, {
      deviceId: evidence.deviceId,
      eventType: 'STAFF_DECISION',
      userId: evidence.userId,
      metadata: {decision, evidenceId: evidence.id, identifierType: evidence.identifier_type},
    });
    await updateDeviceVerification(client, evidence.deviceId, evidence.userId);
    await client.query('COMMIT');
    res.json({
      evidenceStatus: evidence.evidence_status,
      id: evidence.id,
      identifierType: evidence.identifier_type,
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(500).json({error: error.message || 'Unable to review identifier evidence.'});
  } finally {
    client.release();
  }
});

function parseDocument(body) {
  const type = String(body?.type || '').toUpperCase();
  if (!DOCUMENT_TYPES.has(type)) {
    const error = new Error('Invalid ownership document type.');
    error.statusCode = 400;
    throw error;
  }
  let metadata = {};
  try {
    metadata = JSON.parse(String(body?.metadata || '{}'));
  } catch {
    const error = new Error('Document metadata must be valid JSON.');
    error.statusCode = 400;
    throw error;
  }
  return {metadata, source: String(body?.source || 'FILES').toUpperCase(), type};
}

function toPublicDocument(row) {
  return {
    confirmedAt: row.metadata_confirmed_at || row.confirmedAt,
    confirmedMetadata: row.metadata_confirmed || row.confirmed_metadata,
    createdAt: row.createdAt,
    documentType: row.document_type,
    extractionStatus: row.extraction_status,
    extractedMetadata: row.metadata_extracted || row.extracted_metadata,
    fileName: row.original_file_name,
    originalName: row.original_file_name,
    id: row.id,
    mimeType: row.mime_type,
    extractionConfidence: row.ocr_confidence == null ? null : Number(row.ocr_confidence),
    ownershipScore: row.ownership_score,
    sizeBytes: Number(row.size_bytes),
    source: row.source,
    status: row.verification_status || row.status,
    userConfirmed: row.user_confirmed ?? Boolean(row.confirmedAt),
    verificationStatus: row.verification_status || row.status,
    reviewedAt: row.reviewed_at || null,
    rejectionReason: row.rejection_reason || null,
    deviceId: row.deviceId || null,
  };
}

// Administrators, and staff who hold the "security" department permission. (A plain staff role is not enough.)
async function requireOwnershipReviewer(req, res, next) {
  try {
    if (!['admin', 'staff'].includes(String(req.user?.role || '').toLowerCase()) || !(await hasPermission(pool, req, 'security'))) {
      return res.status(403).json({error: 'Staff ownership review permission is required.'});
    }
    next();
  } catch {
    res.status(503).json({error: 'Review authorization is unavailable.'});
  }
}

async function updateDeviceVerification(client, deviceId, userId) {
  const threshold = Number(process.env.OWNERSHIP_VERIFICATION_SCORE_THRESHOLD || 70);
  const verified = await client.query(
    `SELECT id FROM ownership_documents
     WHERE "deviceId" = $1 AND "userId" = $2 AND verification_status = 'VERIFIED'
       AND ownership_score >= $3 AND deleted_at IS NULL LIMIT 1`,
    [deviceId, userId, threshold],
  );
  const staffIdentifier = await client.query(
    `SELECT id FROM ownership_identifier_evidence
     WHERE "deviceId" = $1 AND evidence_status = 'STAFF_VERIFIED' LIMIT 1`,
    [deviceId],
  );
  const registrationStatus = registrationStatusForEvidence({
    hasEvidence: true,
    hasVerifiedDocument: verified.rowCount > 0,
    staffVerifiedIdentifier: staffIdentifier.rowCount > 0,
    threshold,
    verifiedDocumentScore: verified.rowCount ? threshold : 0,
  });
  await client.query(
    `UPDATE devices SET registration_metadata = jsonb_set(
      COALESCE(registration_metadata, '{}'::jsonb), '{registrationStatus}', to_jsonb($1::text), true
    ) WHERE id = $2 AND "userId" = $3`,
    [registrationStatus, deviceId, userId],
  );
  // The features that need "verified ownership" (backups, transfer, wipe, police report) read devices.trust_status, so it follows the reviewed ownership: reviewer-approved evidence
  // makes it 'verified'; if that approval is later withdrawn it goes back to pending. A suspended or untrusted device is never promoted by this.
  if (registrationStatus === 'VERIFIED') {
    const promoted = await client.query(
      `UPDATE devices SET trust_status = 'verified', "updatedAt" = NOW()
        WHERE id = $1 AND "userId" = $2 AND lower(COALESCE(trust_status, '')) NOT IN ('verified', 'suspended', 'untrusted') RETURNING id`, [deviceId, userId]);
    if (promoted.rowCount) {
      await client.query(`INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1,$2,$3,'DEVICE_TRUST_VERIFIED','INFO',$4::jsonb)`,
        [crypto.randomUUID(), userId, deviceId, JSON.stringify({basis: 'REVIEWED_OWNERSHIP_EVIDENCE'})]);
    }
    await insertVerificationEvent(client, {deviceId, eventType: 'REGISTRATION_COMPLETED', userId});
  } else {
    const withdrawn = await client.query(
      `UPDATE devices SET trust_status = 'pending_verification', "updatedAt" = NOW() WHERE id = $1 AND "userId" = $2 AND lower(COALESCE(trust_status, '')) = 'verified' RETURNING id`, [deviceId, userId]);
    if (withdrawn.rowCount) {
      await client.query(`INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES ($1,$2,$3,'DEVICE_TRUST_WITHDRAWN','WARNING',$4::jsonb)`,
        [crypto.randomUUID(), userId, deviceId, JSON.stringify({reason: 'OWNERSHIP_EVIDENCE_NO_LONGER_VERIFIED'})]);
    }
  }
}

module.exports = router;

'use strict';
/**
 * Staff / admin review queue for ownership documents (receipts, invoices, warranty cards, photos) uploaded for a registered device.
 *
 *   GET /staff/ownership-reviews[?status=PENDING_REVIEW|NEEDS_MORE_INFORMATION|VERIFIED|REJECTED|ALL]   the queue (accounts masked)
 *   GET /staff/ownership-reviews/:id/file                                                                the uploaded file, for the reviewer (every view is recorded)
 *
 * The DECISION (approve / reject / ask for more) is PATCH /ownership-documents/:id/review, in routes/ownership-documents.js: one decision path, one set of rules.
 * Access needs the staff "security" department permission (administrators always have it). The queue tells the reviewer what the server can check for them:
 * whether the serial number / IMEI written on the document is the one on record for the device, and whether the name on it is the account's name. It never returns
 * the recorded identifiers themselves. A reviewer cannot review their own documents.
 */
const fs = require('fs');
const { Router } = require('express');
const { decodeLegacyBase64, decryptIdentifier, normalizeIdentifier } = require('../lib/device-identifiers');
const { ensureOwnershipDocumentSchema, insertVerificationEvent, ownershipStoragePath } = require('../services/ownership-documents');

const STATUSES = new Set(['PENDING_REVIEW', 'NEEDS_MORE_INFORMATION', 'VERIFIED', 'REJECTED']);
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const maskEmail = (email) => {
  const [local, domain] = String(email || '').split('@');
  return local && domain ? `${local.slice(0, 1)}***@${domain}` : 'Account unavailable';
};
const nameKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function createOwnershipReviewStaffRouter({ pool, authenticate, requireStaff }) {
  if (!pool || !authenticate || !requireStaff) throw new Error('Ownership review router dependencies required');
  const router = Router();
  const guard = [authenticate, requireStaff];

  const identifiersOf = (row) => {
    const meta = row.registration_metadata || {};
    return [
      row.serialNumber, row.imei,
      decryptIdentifier(row.serial_number_encrypted) || decodeLegacyBase64(row.serial_number_encrypted),
      decryptIdentifier(row.imei_encrypted) || decodeLegacyBase64(row.imei_encrypted),
      decryptIdentifier(meta.serialNumberEncrypted), decryptIdentifier(meta.imei1Encrypted), decryptIdentifier(meta.imei2Encrypted),
    ].filter(Boolean);
  };

  const view = (row, reviewerId) => {
    const details = row.confirmed_metadata || {};
    const onRecord = identifiersOf(row);
    const shown = normalizeIdentifier(details.deviceIdentifier);
    const purchaser = nameKey(details.purchaserName);
    return {
      id: row.id,
      status: String(row.verification_status || row.status).toUpperCase(),
      documentType: row.document_type,
      fileName: row.original_file_name,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      ownershipScore: row.ownership_score,
      extractionStatus: row.extraction_status,
      fraudFlags: Array.isArray(row.fraud_flags) ? row.fraud_flags : [],
      createdAt: row.createdAt,
      reviewedAt: row.reviewed_at || null,
      rejectionReason: row.rejection_reason || null,
      owner: { name: row.owner_name || null, email: maskEmail(row.owner_email) },
      device: { id: row.deviceId, name: row.device_name, model: row.model || null, trustStatus: row.trust_status || null, identifiersOnRecord: onRecord.length },
      details: {
        merchantName: details.merchantName || '', purchaseDate: details.purchaseDate || '', totalAmount: details.totalAmount || '',
        invoiceNumber: details.invoiceNumber || '', purchaserName: details.purchaserName || '', currency: details.currency || '',
      },
      // What the server could check. The identifiers themselves are never sent.
      checks: {
        identifierMatch: !shown ? 'NOT_PROVIDED' : !onRecord.length ? 'NOTHING_ON_RECORD' : onRecord.some((value) => normalizeIdentifier(value) === shown) ? 'MATCH' : 'NO_MATCH',
        nameMatch: !purchaser ? 'NOT_PROVIDED' : purchaser === nameKey(row.owner_name) ? 'MATCH' : 'DIFFERENT',
      },
      canReview: String(row.owner_id) !== String(reviewerId),
    };
  };

  router.get('/staff/ownership-reviews', ...guard, wrap(async (req, res) => {
    const raw = String(req.query.status || 'PENDING_REVIEW').toUpperCase();
    if (raw !== 'ALL' && !STATUSES.has(raw)) throw fail(400, 'BAD_STATUS', 'Unknown status.');
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    await ensureOwnershipDocumentSchema(pool);
    const rows = (await pool.query(
      `SELECT od.*, d.name AS device_name, d.model, d.trust_status, d."serialNumber", d.imei, d.serial_number_encrypted, d.imei_encrypted, d.registration_metadata,
              d."userId" AS owner_id, u.email AS owner_email, u.name AS owner_name
         FROM ownership_documents od
         JOIN devices d ON d.id = od."deviceId"
         LEFT JOIN users u ON u.id::text = od."userId"
        WHERE od.deleted_at IS NULL AND ($1::text = 'ALL' OR od.verification_status = $1)
        ORDER BY od."createdAt" ASC LIMIT $2`, [raw, limit])).rows;
    res.set('Cache-Control', 'private, no-store').json({ documents: rows.map((row) => view(row, req.auth.userId)) });
  }));

  router.get('/staff/ownership-reviews/:id/file', ...guard, wrap(async (req, res) => {
    await ensureOwnershipDocumentSchema(pool);
    const row = (await pool.query(
      `SELECT id, "userId", "deviceId", original_file_name, storage_key, mime_type FROM ownership_documents WHERE id = $1 AND deleted_at IS NULL`, [req.params.id])).rows[0];
    if (!row) throw fail(404, 'NOT_FOUND', 'Ownership document not found.');
    const file = ownershipStoragePath(row.storage_key);
    if (!fs.existsSync(file)) throw fail(404, 'FILE_MISSING', 'The stored file is missing.');
    await insertVerificationEvent(pool, { documentId: row.id, deviceId: row.deviceId, userId: String(row.userId), eventType: 'STAFF_DOCUMENT_VIEWED', metadata: { viewedBy: String(req.auth.userId) } });
    const safeName = String(row.original_file_name || 'document').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
    res.set({ 'Content-Type': row.mime_type, 'Content-Disposition': `inline; filename="${safeName}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }));

  // errors thrown above carry a status; anything else is a 500 without details
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ code: status === 500 ? 'INTERNAL_ERROR' : error.code, error: status === 500 ? 'The request could not be completed.' : error.message });
  });
  return router;
}

module.exports = { createOwnershipReviewStaffRouter };

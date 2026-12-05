'use strict';
/**
 * Smart Receipt Vault service (guide: repository section 4, plus sections 12, 15 and 17).
 *
 * Boundaries that hold everywhere in this file:
 *  - Every read and write is scoped to the authenticated account. Another account's receipt id answers 404, and an identical
 *    file in another account is never disclosed.
 *  - A receipt is not an ownership-verification record. Linking one to a device records evidence and nothing else: it never
 *    changes the device's ownership, verification or trust state and never authorizes a device command.
 *  - Original bytes are preserved encrypted and never overwritten; the SHA-256 is computed from the exact upload.
 */

const crypto = require('crypto');
const path = require('path');
const storage = require('./storage');
const {appendReceiptAudit} = require('./audit');
const {
  SCHEMA_VERSION, findIdentifiers, maskIdentifier, receiptFingerprint, sha256, triageReceipt, validateAnalysisResult, validateConfirmation,
} = require('./analysis');
const {limitsFor, normalizePlanId} = require('../billing/plan-limits');

const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
const SOURCES = new Set(['CAMERA', 'GALLERY', 'FILE_UPLOAD', 'EMAIL', 'MERCHANT_API']);
// Email and merchant intake must come from a server-side connector that has verified the sender; never from the upload route.
const CLIENT_SOURCES = new Set(['CAMERA', 'GALLERY', 'FILE_UPLOAD']);
const REVIEWABLE = new Set(['NEEDS_REVIEW', 'REVIEWED', 'LINKED']);

function httpError(statusCode, message, code) {
  return Object.assign(new Error(message), {statusCode, code});
}

async function inTransaction(db, fn) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Uploads this calendar month (UTC), deleted ones included so delete-and-reupload cannot reset the quota. */
async function quotaUsage(db, userId, now = new Date()) {
  const count = await db.query('SELECT count(*)::int AS n FROM receipts WHERE user_id = $1 AND created_at >= $2', [String(userId), monthStart(now)]);
  return Number(count.rows[0]?.n || 0);
}

function safeFileName(name) {
  const base = path.basename(String(name || 'receipt')).normalize('NFKC').replace(/[^\w.\- ]+/g, '_').trim();
  return (base || 'receipt').slice(0, 120);
}

/**
 * Intake: validate, preserve, record, queue. The file is NOT scanned here; it waits in QUARANTINED until the worker's malware
 * scan passes, and nothing reads its contents before that.
 * @param {{userId:string, planId:string, file:{buffer:Buffer, mimetype:string, originalname:string}, source:string, connector?:boolean}} input
 */
async function createReceipt(db, {userId, planId, file, source, connector = false}) {
  const normalizedSource = String(source || 'FILE_UPLOAD').toUpperCase();
  if (!SOURCES.has(normalizedSource) || (!connector && !CLIENT_SOURCES.has(normalizedSource))) throw httpError(400, 'Unsupported receipt source.', 'RECEIPT_SOURCE_INVALID');
  if (!file?.buffer?.length) throw httpError(400, 'Receipt file is required.', 'RECEIPT_FILE_REQUIRED');
  if (file.buffer.length > MAX_RECEIPT_BYTES) throw httpError(413, 'Receipt must be 15 MB or smaller.', 'RECEIPT_TOO_LARGE');

  // Magic-byte type detection and image/PDF structure checks (the declared MIME type is never trusted).
  const {inspectOwnershipFile} = require('../services/ownership-documents');
  const inspected = await inspectOwnershipFile(file.buffer, file.mimetype).catch((error) => {
    throw httpError(error.statusCode || 415, error.statusCode === 413 ? 'Receipt must be 15 MB or smaller.' : 'Upload a PDF, JPEG, PNG, WebP or HEIC receipt.', 'RECEIPT_FILE_INVALID');
  });

  const receiptId = crypto.randomUUID();
  const storageKey = storage.makeStorageKey(receiptId);
  await storage.putReceipt({key: storageKey, buffer: file.buffer}).catch((error) => {
    throw httpError(503, 'Receipt storage is unavailable.', error.code === 'SECURE_FILE_CONFIG' ? 'RECEIPT_STORAGE_NOT_CONFIGURED' : 'RECEIPT_STORAGE_UNAVAILABLE');
  });

  try {
    return await inTransaction(db, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`receipt-intake:${userId}`]);
      const quota = limitsFor(normalizePlanId(planId)).receiptUploadsPerMonth;
      if (quota != null && (await quotaUsage(client, userId)) >= quota) {
        throw httpError(402, `Your plan includes ${quota} receipt uploads a month. Upgrade for more.`, 'RECEIPT_QUOTA_REACHED');
      }
      const duplicate = await client.query('SELECT id FROM receipts WHERE user_id = $1 AND sha256 = $2 AND deleted_at IS NULL LIMIT 1', [String(userId), inspected.sha256]);
      if (duplicate.rowCount) {
        throw Object.assign(httpError(409, 'This exact receipt file is already in your vault.', 'RECEIPT_DUPLICATE_FILE'), {receiptId: duplicate.rows[0].id});
      }
      const inserted = await client.query(
        `INSERT INTO receipts (id, user_id, source, original_file_name, mime_type, size_bytes, sha256, storage_key, status, scan_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'QUARANTINED', 'PENDING')
         RETURNING id, status, scan_status, sha256, created_at`,
        [receiptId, String(userId), normalizedSource, safeFileName(file.originalname), inspected.mimeType, file.buffer.length, inspected.sha256, storageKey],
      );
      await client.query(`INSERT INTO receipt_jobs (receipt_id, job_type) VALUES ($1, 'SCAN_AND_EXTRACT') ON CONFLICT (receipt_id, job_type) DO NOTHING`, [receiptId]);
      await appendReceiptAudit(client, {
        receiptId, userId, action: 'RECEIPT_UPLOADED',
        details: {source: normalizedSource, mimeType: inspected.mimeType, sizeBytes: file.buffer.length, sha256: inspected.sha256},
      });
      return inserted.rows[0];
    });
  } catch (error) {
    // A refused or failed insert must not leave an orphaned private object.
    await storage.deleteReceipt(storageKey).catch(() => {});
    throw error;
  }
}

const LIST_COLUMNS = `id, source, document_type, original_file_name, mime_type, size_bytes, status, scan_status, extraction_status,
  extracted_metadata, confirmed_metadata, extraction_confidence, duplicate_of IS NOT NULL AS possible_duplicate, duplicate_reviewed,
  device_id, warranty_until, return_until, user_confirmed_at, created_at, updated_at`;

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    source: row.source,
    documentType: row.document_type,
    fileName: row.original_file_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    status: row.status,
    scanStatus: row.scan_status,
    extractionStatus: row.extraction_status,
    // Candidates are labelled as such: they are not the owner's confirmed details.
    suggested: row.extracted_metadata || {},
    confirmed: row.confirmed_metadata || {},
    extractionConfidence: row.extraction_confidence == null ? null : Number(row.extraction_confidence),
    possibleDuplicate: Boolean(row.possible_duplicate),
    duplicateReviewed: Boolean(row.duplicate_reviewed),
    deviceId: row.device_id,
    warrantyUntil: row.warranty_until ? new Date(row.warranty_until).toISOString().slice(0, 10) : null,
    returnUntil: row.return_until ? new Date(row.return_until).toISOString().slice(0, 10) : null,
    userConfirmedAt: row.user_confirmed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listReceipts(db, userId, {limit = 50, before = null, deviceId = null} = {}) {
  const capped = Math.max(1, Math.min(100, Number(limit) || 50));
  const params = [String(userId), capped + 1];
  let where = 'user_id = $1 AND deleted_at IS NULL';
  if (before) { params.push(new Date(before)); where += ` AND created_at < $${params.length}`; }
  if (deviceId) { params.push(String(deviceId)); where += ` AND device_id = $${params.length}`; }
  const rows = (await db.query(`SELECT ${LIST_COLUMNS} FROM receipts WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $2`, params)).rows;
  const page = rows.slice(0, capped).map(toPublic);
  return {receipts: page, nextBefore: rows.length > capped ? page[page.length - 1].createdAt : null};
}

async function loadOwned(db, userId, receiptId, {lock = false} = {}) {
  const row = (await db.query(
    `SELECT *, duplicate_of IS NOT NULL AS possible_duplicate FROM receipts WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [String(receiptId), String(userId)],
  )).rows[0];
  if (!row) throw httpError(404, 'Receipt not found.', 'RECEIPT_NOT_FOUND');
  return row;
}

/** Owned devices whose registered IMEI/serial hash equals one read from this receipt: suggestions only, never automatic links. */
async function suggestedDevices(db, userId, receiptId) {
  try {
    return (await db.query(
      `SELECT DISTINCT r."deviceId" AS device_id, m.identifier_type, m.masked_value
         FROM receipt_identifier_matches m
         JOIN device_identifier_registry r ON r.identifier_type = m.identifier_type AND r.value_hash = m.identifier_hash
         JOIN devices d ON d.id = r."deviceId" AND d."userId" = $2
        WHERE m.receipt_id = $1`,
      [receiptId, String(userId)],
    )).rows.map((row) => ({deviceId: row.device_id, matchedBy: row.identifier_type, maskedIdentifier: row.masked_value}));
  } catch (error) {
    if (error?.code === '42P01') return [];
    throw error;
  }
}

async function getReceipt(db, userId, receiptId) {
  const row = await loadOwned(db, userId, receiptId);
  const [analysis, identifiers, suggestions, timeline] = await Promise.all([
    db.query(`SELECT id, status, provider, model, schema_version, classification, findings, limitations, requires_human_review, created_at
                FROM receipt_ai_analyses WHERE receipt_id = $1 ORDER BY created_at DESC LIMIT 1`, [row.id]),
    db.query('SELECT identifier_type, masked_value FROM receipt_identifier_matches WHERE receipt_id = $1 GROUP BY identifier_type, masked_value', [row.id]),
    suggestedDevices(db, userId, row.id),
    db.query('SELECT action, created_at FROM receipt_audit_events WHERE receipt_id = $1 AND user_id = $2 ORDER BY id', [row.id, String(userId)]),
  ]);
  const latest = analysis.rows[0];
  return {
    ...toPublic(row),
    analysis: latest ? {
      id: latest.id, status: latest.status, provider: latest.provider, model: latest.model, schemaVersion: latest.schema_version,
      classification: latest.classification, findings: latest.findings, limitations: latest.limitations, requiresHumanReview: latest.requires_human_review, createdAt: latest.created_at,
    } : null,
    identifiersFound: identifiers.rows.map((r) => ({type: r.identifier_type, masked: r.masked_value})),
    suggestedDevices: suggestions,
    timeline: timeline.rows.map((r) => ({action: r.action, at: r.created_at})),
  };
}

/** Runs triage and stores it with provider, model, schema and input/output hashes (guide 17: reproducibility). */
async function recordAnalysis(client, {receiptId, userId, input, provider = 'rules', model = SCHEMA_VERSION}) {
  const id = crypto.randomUUID();
  try {
    const result = validateAnalysisResult(triageReceipt(input));
    await client.query(
      `INSERT INTO receipt_ai_analyses (id, receipt_id, user_id, status, provider, model, schema_version, input_hash, output_hash, classification, findings, limitations, requires_human_review)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13)`,
      [id, receiptId, String(userId), result.requiresHumanReview ? 'NEEDS_REVIEW' : 'COMPLETED', provider, model, SCHEMA_VERSION,
        sha256({fields: input.fields, extractionStatus: input.extractionStatus, textHash: sha256(String(input.text || ''))}), sha256(result),
        result.classification, JSON.stringify(result.findings), JSON.stringify(result.limitations), result.requiresHumanReview],
    );
    await appendReceiptAudit(client, {receiptId, userId, actorId: 'system:receipt-triage', action: 'RECEIPT_ANALYZED', details: {analysisId: id, findingCount: result.findings.length, schemaVersion: SCHEMA_VERSION}});
    return {id, ...result};
  } catch (error) {
    // A failed analysis never blocks manual review: it is recorded and the receipt stays reviewable.
    await client.query(
      `INSERT INTO receipt_ai_analyses (id, receipt_id, user_id, status, provider, model, schema_version, input_hash, error_code)
       VALUES ($1, $2, $3, 'FAILED', $4, $5, $6, $7, $8)`,
      [id, receiptId, String(userId), provider, model, SCHEMA_VERSION, sha256(String(input.text || '')), String(error.code || 'ANALYSIS_FAILED').slice(0, 60)],
    );
    return null;
  }
}

function sameValue(extracted, confirmed) {
  if (extracted === null || extracted === undefined || extracted === '') return false;
  const a = Number(extracted); const b = Number(confirmed);
  if (typeof extracted === 'number' && Number.isFinite(a) && Number.isFinite(b)) return Math.round(a * 100) === Math.round(b * 100);
  return String(extracted).trim().toLowerCase() === String(confirmed).trim().toLowerCase();
}

/** The owner confirms (and may correct) every important field. Provenance records which fields the owner changed. */
async function reviewReceipt(db, {userId, receiptId, metadata}) {
  const confirmed = validateConfirmation(metadata);
  return inTransaction(db, async (client) => {
    const row = await loadOwned(client, userId, receiptId, {lock: true});
    if (!REVIEWABLE.has(row.status)) throw httpError(409, 'This receipt is not ready for review yet.', 'RECEIPT_NOT_REVIEWABLE');

    const fingerprint = receiptFingerprint(confirmed.fields);
    const match = fingerprint
      ? (await client.query(
        `SELECT id FROM receipts WHERE user_id = $1 AND id <> $2 AND fingerprint = $3 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`,
        [String(userId), row.id, fingerprint],
      )).rows[0]
      : null;
    const extracted = row.extracted_metadata || {};
    const provenance = Object.fromEntries(Object.entries(confirmed.fields).filter(([, v]) => v !== null).map(([key, value]) => [
      key, sameValue(extracted[key], value) ? 'EXTRACTED_AND_CONFIRMED' : 'ENTERED_BY_OWNER',
    ]));
    await client.query(
      `UPDATE receipts
          SET confirmed_metadata = $1::jsonb, field_provenance = $2::jsonb, document_type = $3, fingerprint = $4,
              duplicate_of = $5, duplicate_match_type = $6, duplicate_reviewed = false,
              warranty_until = $7, return_until = $8, user_confirmed_at = now(), updated_at = now(),
              status = CASE WHEN device_id IS NULL THEN 'REVIEWED' ELSE 'LINKED' END
        WHERE id = $9 AND user_id = $10`,
      [JSON.stringify(confirmed.fields), JSON.stringify(provenance), confirmed.documentType, fingerprint, match?.id || null, match ? 'NORMALIZED_FIELDS' : null,
        confirmed.warrantyUntil, confirmed.returnUntil, row.id, String(userId)],
    );
    await appendReceiptAudit(client, {
      receiptId: row.id, userId, action: 'RECEIPT_USER_REVIEWED',
      details: {confirmedFields: Object.keys(provenance).sort(), ownerEdited: Object.keys(provenance).filter((k) => provenance[k] === 'ENTERED_BY_OWNER').sort(), possibleDuplicate: Boolean(match)},
    });
    const analysis = await recordAnalysis(client, {
      receiptId: row.id, userId,
      input: {fields: confirmed.fields, extractionStatus: row.extraction_status, nearDuplicate: Boolean(match)},
    });
    return {
      id: row.id,
      status: row.device_id ? 'LINKED' : 'REVIEWED',
      // A possible duplicate is a review suggestion; the other receipt's details are not returned.
      possibleDuplicate: Boolean(match),
      duplicateMatchType: match ? 'NORMALIZED_FIELDS' : null,
      findings: analysis?.findings || [],
    };
  });
}

/** The owner dismisses a possible-duplicate suggestion after looking at it. Nothing is deleted either way. */
async function dismissDuplicate(db, {userId, receiptId}) {
  return inTransaction(db, async (client) => {
    const row = await loadOwned(client, userId, receiptId, {lock: true});
    if (!row.duplicate_of) throw httpError(409, 'There is no duplicate suggestion on this receipt.', 'RECEIPT_NO_DUPLICATE');
    await client.query('UPDATE receipts SET duplicate_reviewed = true, updated_at = now() WHERE id = $1', [row.id]);
    await appendReceiptAudit(client, {receiptId: row.id, userId, action: 'RECEIPT_DUPLICATE_REVIEWED', details: {}});
    return {id: row.id, duplicateReviewed: true};
  });
}

/**
 * Links a reviewed receipt to one of the owner's registered devices. Evidence only: the device's ownership, verification and
 * trust state are not touched. When the receipt names an IMEI/serial, the result says whether it matches the device's record.
 */
async function linkReceiptToDevice(db, {userId, receiptId, deviceId}) {
  return inTransaction(db, async (client) => {
    const row = await loadOwned(client, userId, receiptId, {lock: true});
    const device = await client.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [String(deviceId), String(userId)]);
    if (!device.rowCount) throw httpError(404, 'Device not found.', 'DEVICE_NOT_FOUND');
    if (!['REVIEWED', 'LINKED'].includes(row.status)) throw httpError(409, 'Review and confirm the receipt before linking it.', 'RECEIPT_NOT_REVIEWED');
    const suggestions = await suggestedDevices(client, userId, row.id);
    const identifierMatch = suggestions.some((s) => s.deviceId === device.rows[0].id);
    await client.query(
      `UPDATE receipts SET device_id = $1, status = 'LINKED', linked_at = now(), link_provenance = 'USER_CONFIRMED', updated_at = now() WHERE id = $2`,
      [device.rows[0].id, row.id],
    );
    await appendReceiptAudit(client, {
      receiptId: row.id, userId, action: 'RECEIPT_LINKED_TO_DEVICE',
      details: {deviceId: device.rows[0].id, previousDeviceId: row.device_id || null, identifierMatch, provenance: 'USER_CONFIRMED'},
    });
    return {id: row.id, deviceId: device.rows[0].id, status: 'LINKED', identifierMatch, ownershipChanged: false};
  });
}

async function unlinkReceipt(db, {userId, receiptId}) {
  return inTransaction(db, async (client) => {
    const row = await loadOwned(client, userId, receiptId, {lock: true});
    if (!row.device_id) throw httpError(409, 'This receipt is not linked to a device.', 'RECEIPT_NOT_LINKED');
    await client.query(`UPDATE receipts SET device_id = NULL, status = 'REVIEWED', linked_at = NULL, link_provenance = NULL, updated_at = now() WHERE id = $1`, [row.id]);
    await appendReceiptAudit(client, {receiptId: row.id, userId, action: 'RECEIPT_UNLINKED_FROM_DEVICE', details: {deviceId: row.device_id}});
    return {id: row.id, deviceId: null, status: 'REVIEWED'};
  });
}

/** The original bytes, for the owner only, and only once the malware scan has passed (or scanning was explicitly off in development). */
async function readReceiptFile(db, {userId, receiptId}) {
  const row = await loadOwned(db, userId, receiptId);
  if (!['CLEAN', 'NOT_SCANNED'].includes(row.scan_status)) throw httpError(409, 'This file is not available until its security scan has passed.', 'RECEIPT_NOT_SCANNED');
  const buffer = await storage.getReceipt(row.storage_key);
  if (sha256Buffer(buffer) !== row.sha256) throw httpError(500, 'The stored file failed its integrity check.', 'RECEIPT_INTEGRITY_FAILED');
  await inTransaction(db, (client) => appendReceiptAudit(client, {receiptId: row.id, userId, action: 'RECEIPT_FILE_DOWNLOADED', details: {}}));
  return {buffer, mimeType: row.mime_type, fileName: row.original_file_name, sha256: row.sha256};
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** Owner deletion. A legal hold blocks it. The record is kept (soft delete) with its audit trail; the stored file is removed. */
async function deleteReceipt(db, {userId, receiptId, reason = 'OWNER_REQUEST'}) {
  const row = await inTransaction(db, async (client) => {
    const current = await loadOwned(client, userId, receiptId, {lock: true});
    if (current.legal_hold) throw httpError(409, 'This receipt is under a legal hold and cannot be deleted.', 'RECEIPT_LEGAL_HOLD');
    await client.query(`UPDATE receipts SET status = 'DELETED', deleted_at = now(), updated_at = now() WHERE id = $1`, [current.id]);
    await client.query(`UPDATE receipt_jobs SET status = 'FAILED', last_error = 'RECEIPT_DELETED', updated_at = now() WHERE receipt_id = $1 AND status IN ('PENDING','RETRY')`, [current.id]);
    await appendReceiptAudit(client, {receiptId: current.id, userId, action: 'RECEIPT_DELETED', details: {reason, sha256: current.sha256}});
    return current;
  });
  await storage.deleteReceipt(row.storage_key).catch(() => {}); // the retention job retries files whose removal failed
  return {id: row.id, status: 'DELETED'};
}

module.exports = {
  CLIENT_SOURCES,
  MAX_RECEIPT_BYTES,
  createReceipt,
  deleteReceipt,
  dismissDuplicate,
  findIdentifiers,
  getReceipt,
  linkReceiptToDevice,
  listReceipts,
  maskIdentifier,
  quotaUsage,
  readReceiptFile,
  recordAnalysis,
  reviewReceipt,
  unlinkReceipt,
};

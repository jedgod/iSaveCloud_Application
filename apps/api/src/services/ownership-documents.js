const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const {PDFParse} = require('pdf-parse');
const {ensureOnce} = require('../lib/schema-once');
const {keyedIdentifierHash, legacyIdentifierHashes} = require('../lib/device-identifiers');

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const STORAGE_ROOT = process.env.OWNERSHIP_DOCUMENT_ROOT || path.resolve(process.cwd(), 'storage', 'ownership-documents');
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/heic',
  'image/heif',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

async function ensureOwnershipDocumentSchemaDdl(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_documents (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT REFERENCES devices(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      source TEXT NOT NULL,
      original_file_name TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'UPLOADED',
      verification_status TEXT NOT NULL DEFAULT 'UPLOADED',
      extraction_status TEXT NOT NULL DEFAULT 'NOT_STARTED',
      extracted_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      confirmed_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      ownership_score INTEGER NOT NULL DEFAULT 0,
      fraud_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
      reviewed_by TEXT,
      reviewed_at TIMESTAMP,
      rejection_reason TEXT,
      deleted_at TIMESTAMP,
      "confirmedAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW(),
      "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    ALTER TABLE ownership_documents
      ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'UPLOADED',
      ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
      ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP
  `);
  await client.query(`
    UPDATE ownership_documents
    SET verification_status = CASE
      WHEN status = 'NEEDS_REVIEW' THEN 'PENDING_REVIEW'
      WHEN status IN ('UPLOADED','PROCESSING','PENDING_REVIEW','VERIFIED','REJECTED','NEEDS_MORE_INFORMATION') THEN status
      ELSE verification_status
    END,
    extraction_status = CASE
      WHEN extraction_status = 'PENDING' THEN 'NOT_STARTED'
      WHEN extraction_status = 'NEEDS_REVIEW' THEN 'FAILED'
      ELSE extraction_status
    END
    WHERE status = 'NEEDS_REVIEW' OR extraction_status IN ('PENDING','NEEDS_REVIEW')
  `);
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ownership_documents_user_hash
      ON ownership_documents("userId", sha256)
  `);
  await client.query('CREATE INDEX IF NOT EXISTS idx_ownership_documents_sha256 ON ownership_documents(sha256)');
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_ownership_documents_device_time
      ON ownership_documents("deviceId", "createdAt" DESC)
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_document_audit (
      id TEXT PRIMARY KEY,
      "documentId" TEXT NOT NULL REFERENCES ownership_documents(id) ON DELETE CASCADE,
      "userId" TEXT NOT NULL,
      action TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_document_metadata (
      "documentId" TEXT PRIMARY KEY REFERENCES ownership_documents(id) ON DELETE CASCADE,
      extracted_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      confirmed_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      user_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
      confirmed_at TIMESTAMP,
      ocr_confidence DOUBLE PRECISION,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_verification_events (
      id TEXT PRIMARY KEY,
      "documentId" TEXT REFERENCES ownership_documents(id) ON DELETE CASCADE,
      "deviceId" TEXT REFERENCES devices(id) ON DELETE CASCADE,
      "userId" TEXT NOT NULL,
      event_type TEXT NOT NULL,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_ownership_verification_events_device_time
      ON ownership_verification_events("deviceId", created_at DESC)
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_identifier_evidence (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      identifier_type TEXT NOT NULL,
      value_hash TEXT,
      evidence_status TEXT NOT NULL DEFAULT 'NOT_PROVIDED',
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW(),
      "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW(),
      UNIQUE("deviceId", identifier_type)
    )
  `);
  await client.query('CREATE INDEX IF NOT EXISTS idx_ownership_identifier_evidence_hash ON ownership_identifier_evidence(value_hash)');
}

// Once per process, on its own connection: never DDL inside a request transaction (see lib/schema-once.js).
function ensureOwnershipDocumentSchema(_client) {
  return ensureOnce('ownership-documents', ensureOwnershipDocumentSchemaDdl);
}

async function inspectOwnershipFile(buffer, declaredMimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw httpError(400, 'Document file is empty.');
  if (buffer.length > MAX_FILE_BYTES) throw httpError(413, 'Document must be smaller than 15 MB.');

  const mimeType = detectMimeType(buffer);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) throw httpError(415, 'Use a PDF, JPG, PNG, WEBP, or HEIC file.');
  if (mimeType === 'application/pdf' && buffer.subarray(0, 5).toString() !== '%PDF-') {
    throw httpError(415, 'The selected file is not a valid PDF.');
  }
  if (mimeType.startsWith('image/')) {
    try {
      await sharp(buffer).metadata();
    } catch {
      throw httpError(415, 'The selected file is not a valid image.');
    }
  }
  return {mimeType, sha256: crypto.createHash('sha256').update(buffer).digest('hex')};
}

/** Text that is really in the document. A scanned or image-only PDF has no text layer, only page markers such as "-- 1 of 1 --": that is NOT a successful read. */
function meaningfulText(raw) {
  const text = String(raw || '').replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, '').trim();
  return text.length >= 20 ? text : '';
}

async function extractOwnershipMetadata(buffer, mimeType) {
  if (mimeType !== 'application/pdf') {
    return {extractionStatus: 'FAILED', metadata: {}, text: ''};
  }

  const parser = new PDFParse({data: buffer});
  try {
    const result = await parser.getText();
    const text = meaningfulText(String(result?.text || '').slice(0, 50000));
    return {
      extractionStatus: text ? 'EXTRACTED' : 'FAILED',
      metadata: text ? suggestMetadata(text) : {},
      text,
    };
  } catch {
    return {extractionStatus: 'FAILED', metadata: {}, text: ''};
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

function suggestMetadata(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const date = String(text || '').match(/\b(20\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))\b/);
  const total = String(text || '').match(/(?:total|amount due)\s*:?\s*(?:[A-Z]{3}\s*)?\$?\s*([0-9]+(?:[.,][0-9]{2})?)/i);
  const invoice = String(text || '').match(/(?:invoice|order|receipt)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
  return {
    invoiceNumber: invoice?.[1] || '',
    merchantName: lines[0]?.slice(0, 160) || '',
    purchaseDate: date?.[1]?.replace(/[/.]/g, '-') || '',
    totalAmount: total?.[1]?.replace(',', '.') || '',
  };
}

function detectMimeType(buffer) {
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  const heicBrand = buffer.subarray(8, 12).toString();
  if (buffer.subarray(4, 8).toString() === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(heicBrand)) return 'image/heic';
  return '';
}

function validateConfirmedMetadata(documentType, metadata) {
  const value = metadata && typeof metadata === 'object' ? metadata : {};
  if (documentType === 'PURCHASE_RECEIPT' || documentType === 'INVOICE') {
    if (!String(value.merchantName || '').trim()) throw httpError(400, 'Merchant name is required.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value.purchaseDate || ''))) {
      throw httpError(400, 'Purchase date must use YYYY-MM-DD.');
    }
    const purchaseDate = new Date(`${value.purchaseDate}T00:00:00Z`);
    if (Number.isNaN(purchaseDate.getTime()) || purchaseDate > new Date()) {
      throw httpError(400, 'Purchase date cannot be in the future.');
    }
    if (value.totalAmount !== '' && value.totalAmount != null) {
      const totalAmount = Number(value.totalAmount);
      if (!Number.isFinite(totalAmount) || totalAmount < 0) {
        throw httpError(400, 'Enter a valid non-negative total amount.');
      }
    }
  }
  return value;
}

function calculateOwnershipScore(metadata, deviceIdentifiers) {
  let score = 20;
  if (metadata.merchantName && metadata.purchaseDate) score += 20;
  if (metadata.totalAmount) score += 10;
  if (metadata.invoiceNumber) score += 10;
  if (metadata.purchaserName) score += 10;
  const documentIdentifier = normalizeIdentifier(metadata.deviceIdentifier);
  if (documentIdentifier && deviceIdentifiers.some(value => normalizeIdentifier(value) === documentIdentifier)) score += 25;
  return Math.min(score, 95);
}

function registrationStatusForEvidence({
  hasEvidence,
  hasVerifiedDocument = false,
  staffVerifiedIdentifier = false,
  threshold = 70,
  verifiedDocumentScore = 0,
}) {
  if (staffVerifiedIdentifier || (hasVerifiedDocument && verifiedDocumentScore >= threshold)) return 'VERIFIED';
  return hasEvidence ? 'UNDER_REVIEW' : 'PENDING_OWNERSHIP_VERIFICATION';
}

async function persistOwnershipDocument(client, {deviceId, document, file, userId, deviceIdentifiers = [], writtenFiles = null}) {
  await ensureOwnershipDocumentSchema(client);
  const buffer = file.buffer || await fs.readFile(file.path);
  const inspected = await inspectOwnershipFile(buffer, file.mimetype);
  const existing = await client.query(
    'SELECT * FROM ownership_documents WHERE "userId" = $1 AND sha256 = $2 LIMIT 1',
    [userId, inspected.sha256],
  );
  if (existing.rowCount) throw httpError(409, 'This document has already been uploaded.');

  const otherAccount = await client.query(
    'SELECT id FROM ownership_documents WHERE "userId" <> $1 AND sha256 = $2 LIMIT 1',
    [userId, inspected.sha256],
  );
  const extracted = await extractOwnershipMetadata(buffer, inspected.mimeType);
  const confirmedMetadata = document.skipConfirmation
    ? {}
    : validateConfirmedMetadata(document.type, document.metadata);
  const fraudFlags = otherAccount.rowCount ? ['DUPLICATE_HASH_OTHER_ACCOUNT'] : [];
  const ownershipScore = calculateOwnershipScore(confirmedMetadata, deviceIdentifiers);
  const id = crypto.randomUUID();
  const extension = extensionFor(inspected.mimeType);
  const storageKey = `${userId}/${deviceId}/${id}${extension}`;
  const storagePath = path.join(STORAGE_ROOT, storageKey);
  await fs.mkdir(path.dirname(storagePath), {recursive: true});
  await fs.writeFile(storagePath, buffer, {flag: 'wx'});
  // The caller deletes these if its surrounding transaction fails (the file exists before the database row is committed).
  if (Array.isArray(writtenFiles)) writtenFiles.push(storagePath);

  const result = await client.query(
    `INSERT INTO ownership_documents (
      id, "userId", "deviceId", document_type, source, original_file_name,
      storage_key, mime_type, size_bytes, sha256, status, verification_status,
      extraction_status, extracted_metadata, confirmed_metadata, ownership_score,
      fraud_flags, "confirmedAt"
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PENDING_REVIEW','PENDING_REVIEW',$11,$12::jsonb,$13::jsonb,$14,$15::jsonb,$16)
    RETURNING *`,
    [id, userId, deviceId, document.type, document.source || 'FILES', file.originalname,
      storageKey, inspected.mimeType, buffer.length, inspected.sha256, extracted.extractionStatus,
      JSON.stringify(extracted.metadata), JSON.stringify(confirmedMetadata), ownershipScore, JSON.stringify(fraudFlags),
      document.skipConfirmation ? null : new Date()],
  );
  await client.query(
    `INSERT INTO ownership_document_metadata (
      "documentId", extracted_metadata, confirmed_metadata, user_confirmed, confirmed_at, ocr_confidence
    ) VALUES ($1,$2::jsonb,$3::jsonb,$4,$5,$6)`,
    [id, JSON.stringify(extracted.metadata), JSON.stringify(confirmedMetadata), !document.skipConfirmation,
      document.skipConfirmation ? null : new Date(), extracted.extractionStatus === 'EXTRACTED' ? 0.5 : null],
  );
  await insertVerificationEvent(client, {documentId: id, deviceId, userId, eventType: 'DOCUMENT_UPLOADED'});
  if (extracted.extractionStatus === 'EXTRACTED') {
    await insertVerificationEvent(client, {documentId: id, deviceId, userId, eventType: 'OCR_COMPLETED', metadata: {confidence: 0.5}});
  }
  if (!document.skipConfirmation) {
    await insertVerificationEvent(client, {documentId: id, deviceId, userId, eventType: 'OCR_USER_CONFIRMED'});
  }
  await insertVerificationEvent(client, {documentId: id, deviceId, userId, eventType: 'OWNERSHIP_SCORE_CALCULATED', metadata: {ownershipScore}});
  await insertVerificationEvent(client, {documentId: id, deviceId, userId, eventType: 'DOCUMENT_PENDING_REVIEW'});
  if (file.path) await fs.unlink(file.path).catch(() => undefined);
  return result.rows[0];
}

async function persistIdentifierEvidence(client, {deviceId, identifiers, userId}) {
  await ensureOwnershipDocumentSchema(client);
  for (const [identifierType, rawValue] of Object.entries(identifiers)) {
    const value = normalizeIdentifier(rawValue);
    // Keyed hash (HMAC), not a bare SHA-256 of a low-entropy identifier. Both IMEI slots share one hash type so a phone's second IMEI
    // matches when another account presents it as the first.
    const valueHash = value ? keyedIdentifierHash(identifierType.startsWith('IMEI') ? 'IMEI' : identifierType, value) : null;
    let evidenceStatus = value ? (identifierType.startsWith('IMEI') && /^\d{15}$/.test(value) ? 'FORMAT_VALID' : 'USER_PROVIDED') : 'NOT_PROVIDED';
    if (valueHash) {
      // Also match rows written before keyed hashing existed (plain SHA-256) until the re-protection migration has rewritten them.
      const duplicate = await client.query(
        'SELECT id FROM ownership_identifier_evidence WHERE "userId" <> $1 AND value_hash = ANY($2::text[]) LIMIT 1',
        [userId, [valueHash, ...legacyIdentifierHashes(value)]],
      );
      if (duplicate.rowCount) evidenceStatus = 'DUPLICATE_FLAGGED';
    }
    await client.query(
      `INSERT INTO ownership_identifier_evidence (
        id, "userId", "deviceId", identifier_type, value_hash, evidence_status
      ) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT ("deviceId", identifier_type) DO UPDATE SET
        value_hash = EXCLUDED.value_hash, evidence_status = EXCLUDED.evidence_status, "updatedAt" = NOW()`,
      [crypto.randomUUID(), userId, deviceId, identifierType, valueHash, evidenceStatus],
    );
  }
}

async function insertVerificationEvent(client, {documentId = null, deviceId, userId, eventType, metadata = {}}) {
  await client.query(
    `INSERT INTO ownership_verification_events (
      id, "documentId", "deviceId", "userId", event_type, metadata_json
    ) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [crypto.randomUUID(), documentId, deviceId, userId, eventType, JSON.stringify(metadata)],
  );
}

async function insertDocumentAudit(client, {documentId, userId, action, details = {}}) {
  await client.query(
    'INSERT INTO ownership_document_audit (id, "documentId", "userId", action, details) VALUES ($1,$2,$3,$4,$5::jsonb)',
    [crypto.randomUUID(), documentId, userId, action, JSON.stringify(details)],
  );
}

function ownershipStoragePath(storageKey) {
  const resolved = path.resolve(STORAGE_ROOT, storageKey);
  if (!resolved.startsWith(path.resolve(STORAGE_ROOT) + path.sep)) throw httpError(400, 'Invalid storage key.');
  return resolved;
}

function extensionFor(mimeType) {
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  if (mimeType === 'image/heic' || mimeType === 'image/heif') return '.heic';
  return '.jpg';
}

function normalizeIdentifier(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

module.exports = {
  MAX_FILE_BYTES,
  meaningfulText,
  ensureOwnershipDocumentSchema,
  extractOwnershipMetadata,
  inspectOwnershipFile,
  insertDocumentAudit,
  insertVerificationEvent,
  ownershipStoragePath,
  persistIdentifierEvidence,
  persistOwnershipDocument,
  registrationStatusForEvidence,
  suggestMetadata,
  validateConfirmedMetadata,
};

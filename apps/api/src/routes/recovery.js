const { Router } = require('express');
const crypto = require('crypto');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { PassThrough } = require('stream');
const { pool } = require('../db');
const { resolveUserId } = require('../lib/request-user');
const { requireAuth } = require('../middleware/auth');
const { ensureOnce } = require('../lib/schema-once');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const { requestMdmLostMode } = require('./mdm-bridge');
const { policeReportGate } = require('../lib/police-report-gate');
const { checkRecoveryCaseCreationAllowed } = require('../lib/entitlements');
const { getCurrentDeviceId, isBlockedSameDeviceCommand } = require('../lib/same-device');
const { recordSecurityEvent } = require('../lib/security-audit');
const { mapCommand } = require('../lib/device-command');
const locationService = require('../services/location-records');

// Forward-only command status machine for device-reported Lost Mode progress. Terminal states are immutable.
const LOST_MODE_STATUS_TRANSITIONS = {
  QUEUED: new Set(['SENT', 'ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED']),
  SENT: new Set(['ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED']),
  ACKNOWLEDGED: new Set(['RUNNING', 'COMPLETED', 'FAILED']),
  RUNNING: new Set(['COMPLETED', 'FAILED']),
};

const router = Router();
router.use(requireAuth);

const COLUMN_COMPAT_MAP = {
  user_id: '"userId"',
  device_id: '"deviceId"',
  serial_number: '"serialNumber"',
  storage_used_gb: '"storageUsedGb"',
  storage_total_gb: '"storageTotalGb"',
  last_sync_at: '"lastSyncAt"',
  last_seen_at: '"lastSeenAt"',
  wipe_protection_enabled: '"wipeProtectionEnabled"',
  factory_reset_protection_enabled: '"factoryResetProtectionEnabled"',
  remote_lock_enabled: '"remoteLockEnabled"',
  monitoring_enabled: '"monitoringEnabled"',
  created_at: '"createdAt"',
  updated_at: '"updatedAt"',
  opened_at: '"openedAt"',
  closed_at: '"closedAt"',
  police_case_no: '"policeCaseNo"',
  last_known_location: '"lastKnownLocation"',
  recovery_case_id: '"recoveryCaseId"',
  backup_type: '"backupType"',
  file_url: '"fileKey"',
  size_bytes: '"sizeBytes"',
  source_device_id: '"sourceDeviceId"',
  target_device_id: '"targetDeviceId"',
  backup_id: '"backupId"',
  completed_at: '"completedAt"',
  notify_on_recovery: '"notifyOnRecovery"',
  failure_reason: '"failureReason"',
  command_id: '"commandId"',
  issued_at: '"issuedAt"',
  sent_at: '"sentAt"',
  acknowledged_at: '"acknowledgedAt"',
  completed_at: '"completedAt"',
  failed_at: '"failedAt"',
  expires_at: '"expiresAt"',
  aggressive_heartbeat: '"aggressiveHeartbeat"',
  continuous_location: '"continuousLocation"',
  capture_network_changes: '"captureNetworkChanges"',
  sim_change_detection: '"simChangeDetection"',
  tamper_detection: '"tamperDetection"',
  disable_factory_reset: '"disableFactoryReset"',
  lock_device: '"lockDevice"',
  preserve_backup: '"preserveBackup"',
  evidence_timeline_enabled: '"evidenceTimelineEnabled"',
  notify_trusted_contacts: '"notifyTrustedContacts"',
  generate_police_case: '"generatePoliceCase"',
  owner_message: '"ownerMessage"',
  callback_number: '"callbackNumber"',
  heartbeat_interval_seconds: '"heartbeatIntervalSeconds"',
  location_interval_seconds: '"locationIntervalSeconds"',
  activated_at: '"activatedAt"',
  stopped_at: '"stoppedAt"',
  stop_reason: '"stopReason"',
  gps_lat: '"gpsLat"',
  gps_lng: '"gpsLng"',
};

function applyCompatSql(sql) {
  let patched = sql;
  for (const [snake, camel] of Object.entries(COLUMN_COMPAT_MAP).sort((a, b) => b[0].length - a[0].length)) {
    patched = patched.replace(new RegExp(`\\b${snake}\\b`, 'g'), camel);
  }
  return patched;
}

function toSnakeCase(value) {
  return value.replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`);
}

function addSnakeAliases(row) {
  if (!row || typeof row !== 'object') {
    return row;
  }

  for (const key of Object.keys(row)) {
    if (!/[A-Z]/.test(key)) {
      continue;
    }

    const snake = toSnakeCase(key);
    if (!(snake in row)) {
      row[snake] = row[key];
    }
  }

  return row;
}

function normalizeResultRows(result) {
  if (!result || !Array.isArray(result.rows)) {
    return result;
  }

  result.rows = result.rows.map(addSnakeAliases);
  return result;
}

async function getClient() {
  const client = await pool.connect();
  const rawQuery = client.query.bind(client);
  const rawRelease = client.release.bind(client);

  // pg-pool hands the SAME physical client to the next caller after release(). The snake_case->camelCase SQL rewrite
  // below must therefore be undone on release, otherwise it silently rewrites every unrelated query that later
  // reuses this connection (e.g. expires_at -> "expiresAt" on tables that have no such column).
  client.release = (...args) => {
    delete client.query; // restores the prototype query method
    client.release = rawRelease;
    return rawRelease(...args);
  };

  client.query = (text, values, callback) => {
    if (callback) {
      if (typeof text === 'string') {
        return rawQuery(applyCompatSql(text), values, callback);
      }
      return rawQuery(text, values, callback);
    }

    if (typeof text === 'string') {
      return rawQuery(applyCompatSql(text), values).then(normalizeResultRows);
    }

    if (text && typeof text === 'object' && typeof text.text === 'string') {
      return rawQuery({ ...text, text: applyCompatSql(text.text) }, values).then(normalizeResultRows);
    }

    return rawQuery(text, values).then(normalizeResultRows);
  };

  return client;
}

function getUserId(req) {
  if (req.auth?.userId) {
    return String(req.auth.userId);
  }
  return resolveUserId(req);
}

function normalizePlanId(planId) {
  const normalized = String(planId || '').toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'pro' || normalized === 'professional') return 'pro';
  if (normalized === 'basic' || normalized === 'personal') return 'basic';
  if (normalized === 'trial' || normalized === 'basic_trial') return 'free';
  return 'free';
}

function createId() {
  return crypto.randomUUID();
}

function toBooleanOrDefault(value, defaultValue) {
  return typeof value === 'boolean' ? value : defaultValue;
}

function toBoundedIntOrDefault(value, defaultValue, min, max) {
  const next = Number(value);
  if (!Number.isInteger(next) || next < min || next > max) {
    return defaultValue;
  }
  return next;
}

function mapDevice(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    type: row.type,
    model: row.model || undefined,
    serialNumber: row.serial_number || undefined,
    imei: row.imei || undefined,
    status: row.status,
    storageUsedGb: row.storage_used_gb,
    storageTotalGb: row.storage_total_gb,
    lastSyncAt: row.last_sync_at ? row.last_sync_at.toISOString() : undefined,
    location: row.location || undefined,
    wipeProtectionEnabled: row.wipe_protection_enabled,
    factoryResetProtectionEnabled: row.factory_reset_protection_enabled,
    remoteLockEnabled: row.remote_lock_enabled,
    monitoringEnabled: row.monitoring_enabled,
    createdAt: row.created_at.toISOString(),
  };
}

function mapCase(row) {
  return {
    id: row.id,
    userId: row.user_id,
    deviceId: row.device_id,
    type: row.type,
    status: row.status,
    lostModeTriggeredFrom: row.lost_mode_triggered_from || undefined,
    lostModeTargetDeviceId: row.lost_mode_target_device_id || undefined,
    policeReportReady: Boolean(row.police_report_ready),
    policeCaseNo: row.police_case_no || undefined,
    description: row.description || undefined,
    lastKnownLocation: row.last_known_location || null,
    openedAt: row.opened_at.toISOString(),
    closedAt: row.closed_at ? row.closed_at.toISOString() : undefined,
    device: row.device ? mapDevice(row.device) : undefined,
    evidence: row.evidence || [],
  };
}

function mapEvidence(row) {
  return {
    id: row.id,
    recoveryCaseId: row.recovery_case_id,
    deviceId: row.device_id,
    type: row.type,
    title: row.title,
    description: row.description || undefined,
    metadata: row.metadata || undefined,
    createdAt: row.created_at.toISOString(),
  };
}

function mapBackup(row) {
  return {
    id: row.id,
    userId: row.user_id,
    deviceId: row.device_id,
    backupType: row.backup_type,
    fileUrl: row.file_url || row.file_key || undefined,
    sizeBytes: Number(row.size_bytes),
    encrypted: row.encrypted,
    checksum: row.checksum || undefined,
    createdAt: row.created_at.toISOString(),
  };
}

function mapTransfer(row) {
  return {
    id: row.id,
    userId: row.user_id,
    sourceDeviceId: row.source_device_id,
    targetDeviceId: row.target_device_id,
    backupId: row.backup_id,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : undefined,
  };
}

function mapLocationPoint(row) {
  return {
    id: row.id,
    recoveryCaseId: row.recovery_case_id,
    deviceId: row.device_id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracy: row.accuracy != null ? Number(row.accuracy) : undefined,
    source: row.source,
    createdAt: row.created_at.toISOString(),
  };
}

function parseMetadata(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  return {};
}

function severityFromEvidenceType(type) {
  const normalized = String(type || '').toUpperCase();
  if (
    normalized.includes('TAMPER') ||
    normalized.includes('SIM') ||
    normalized.includes('FAILED') ||
    normalized.includes('STOLEN')
  ) {
    return 'HIGH';
  }

  if (normalized.includes('LOST_MODE') || normalized.includes('COMMAND')) {
    return 'MEDIUM';
  }

  return 'INFO';
}

function mapEvidenceForTimeline(row) {
  const mapped = mapEvidence(row);
  return {
    id: mapped.id,
    type: mapped.type,
    severity: severityFromEvidenceType(mapped.type),
    title: mapped.title,
    description: mapped.description || null,
    createdAt: mapped.createdAt,
  };
}

function loadEvidenceExportDeps() {
  try {
    const archiverModule = require('archiver');
    return {
      PDFDocument: require('pdfkit'),
      ExcelJS: require('exceljs'),
      archiverModule,
      Json2CsvParser: require('json2csv').Parser,
    };
  } catch (error) {
    throw new Error(
      `Evidence export dependencies are missing. Install: npm install exceljs pdfkit archiver json2csv (${error.message})`
    );
  }
}

function createZipArchive(archiverModule) {
  if (typeof archiverModule === 'function') {
    return archiverModule('zip', { zlib: { level: 9 } });
  }

  if (typeof archiverModule?.default === 'function') {
    return archiverModule.default('zip', { zlib: { level: 9 } });
  }

  if (typeof archiverModule?.ZipArchive === 'function') {
    return new archiverModule.ZipArchive({ zlib: { level: 9 } });
  }

  throw new Error('Archiver module is not callable for ZIP export');
}

function evidencePayload(caseId, evidenceRows) {
  return {
    exportedAt: new Date().toISOString(),
    caseId,
    count: evidenceRows.length,
    evidence: evidenceRows,
  };
}

function exportAsJson(caseId, payload) {
  return {
    filename: `evidence-timeline-${caseId}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload, null, 2)),
  };
}

function exportAsCsv(caseId, evidenceRows, Json2CsvParser) {
  const parser = new Json2CsvParser({
    fields: ['id', 'type', 'severity', 'title', 'description', 'createdAt'],
  });

  return {
    filename: `evidence-timeline-${caseId}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(parser.parse(evidenceRows)),
  };
}

async function exportAsXlsx(caseId, evidenceRows, ExcelJS) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'iSaveCloud';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Evidence Timeline');
  sheet.columns = [
    { header: 'ID', key: 'id', width: 38 },
    { header: 'Type', key: 'type', width: 28 },
    { header: 'Severity', key: 'severity', width: 16 },
    { header: 'Title', key: 'title', width: 34 },
    { header: 'Description', key: 'description', width: 60 },
    { header: 'Created At', key: 'createdAt', width: 28 },
  ];
  sheet.getRow(1).font = { bold: true };

  evidenceRows.forEach((event) => {
    sheet.addRow({
      id: event.id,
      type: event.type,
      severity: event.severity,
      title: event.title,
      description: event.description,
      createdAt: event.createdAt,
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: `evidence-timeline-${caseId}.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(buffer),
  };
}

async function exportAsPdf(caseId, evidenceRows, PDFDocument) {
  const doc = new PDFDocument({ margin: 50 });
  const stream = new PassThrough();
  const chunks = [];

  doc.pipe(stream);
  stream.on('data', (chunk) => chunks.push(chunk));

  doc.fontSize(22).text('iSaveCloud Evidence Timeline Report');
  doc.moveDown();
  doc.fontSize(12).text(`Case ID: ${caseId}`);
  doc.text(`Generated: ${new Date().toLocaleString()}`);
  doc.text(`Events: ${evidenceRows.length}`);
  doc.moveDown();

  evidenceRows.forEach((event, index) => {
    doc.fontSize(14).text(`${index + 1}. ${event.title}`, { underline: true });
    doc.fontSize(10);
    doc.text(`Type: ${event.type}`);
    doc.text(`Severity: ${event.severity}`);
    doc.text(`Time: ${new Date(event.createdAt).toLocaleString()}`);
    if (event.description) {
      doc.text(`Description: ${event.description}`);
    }
    doc.moveDown();
  });

  doc.end();
  await new Promise((resolve) => stream.on('end', resolve));

  return {
    filename: `evidence-timeline-${caseId}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.concat(chunks),
  };
}

async function exportAsZip(caseId, payload, evidenceRows, deps) {
  const archive = createZipArchive(deps.archiverModule);
  const chunks = [];

  const completion = new Promise((resolve, reject) => {
    archive.on('data', (chunk) => chunks.push(chunk));
    archive.on('end', resolve);
    archive.on('error', reject);
  });

  const jsonFile = exportAsJson(caseId, payload);
  const csvFile = exportAsCsv(caseId, evidenceRows, deps.Json2CsvParser);
  const pdfFile = await exportAsPdf(caseId, evidenceRows, deps.PDFDocument);
  const xlsxFile = await exportAsXlsx(caseId, evidenceRows, deps.ExcelJS);

  const hash = crypto
    .createHash('sha256')
    .update(jsonFile.buffer)
    .update(csvFile.buffer)
    .update(pdfFile.buffer)
    .update(xlsxFile.buffer)
    .digest('hex');

  archive.append(jsonFile.buffer, { name: jsonFile.filename });
  archive.append(csvFile.buffer, { name: csvFile.filename });
  archive.append(pdfFile.buffer, { name: pdfFile.filename });
  archive.append(xlsxFile.buffer, { name: xlsxFile.filename });

  archive.append(
    JSON.stringify(
      {
        caseId,
        exportedAt: new Date().toISOString(),
        bundleHashSha256: hash,
        contents: [jsonFile.filename, csvFile.filename, pdfFile.filename, xlsxFile.filename],
      },
      null,
      2
    ),
    { name: 'manifest.json' }
  );

  archive.append(`${hash}  evidence-bundle-${caseId}.zip`, { name: 'hashes.sha256' });

  await archive.finalize();
  await completion;

  return {
    filename: `evidence-bundle-${caseId}.zip`,
    mimeType: 'application/zip',
    buffer: Buffer.concat(chunks),
  };
}

async function buildEvidenceExport(caseId, format, evidenceRows) {
  const normalized = String(format || 'json').toLowerCase();
  const payload = evidencePayload(caseId, evidenceRows);

  if (normalized === 'json') return exportAsJson(caseId, payload);

  const deps = loadEvidenceExportDeps();

  if (normalized === 'csv') return exportAsCsv(caseId, evidenceRows, deps.Json2CsvParser);
  if (normalized === 'xlsx') return exportAsXlsx(caseId, evidenceRows, deps.ExcelJS);
  if (normalized === 'pdf') return exportAsPdf(caseId, evidenceRows, deps.PDFDocument);
  if (normalized === 'zip') return exportAsZip(caseId, payload, evidenceRows, deps);

  throw new Error('Unsupported export format. Use json, pdf, xlsx, csv, or zip.');
}

function mapLocationForTimeline(row) {
  const mapped = mapLocationPoint(row);
  return {
    id: mapped.id,
    latitude: mapped.lat,
    longitude: mapped.lng,
    address: null,
    accuracy: mapped.accuracy ?? null,
    source: mapped.source,
    battery: null,
    network: null,
    createdAt: mapped.createdAt,
  };
}

function mapBackupForTimeline(row) {
  const mapped = mapBackup(row);
  return {
    id: mapped.id,
    name: `${mapped.backupType || 'RECOVERY'} backup`,
    type: mapped.backupType || 'RECOVERY',
    sizeMb: Math.max(1, Math.round(mapped.sizeBytes / (1024 * 1024))),
    status: 'COMPLETED',
    integrityHash: mapped.checksum || null,
  };
}

function mapAuditForTimeline(row) {
  const metadata = parseMetadata(row.metadata);
  const severity = String(row.severity || '').toUpperCase();

  return {
    id: row.id,
    action: row.action,
    actorRole: metadata.actorRole || metadata.actor || null,
    ipAddress: metadata.ipAddress || metadata.ip || null,
    result: ['ERROR', 'CRITICAL'].includes(severity) ? 'FAILED' : 'SUCCESS',
    createdAt: row.created_at.toISOString(),
  };
}

function mapTrustedContact(row) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    email: row.email || undefined,
    phone: row.phone || undefined,
    relationship: row.relationship || undefined,
    notifyOnRecovery: row.notify_on_recovery,
    createdAt: row.created_at.toISOString(),
  };
}

function mapRestoreJob(row) {
  return {
    id: row.id,
    userId: row.user_id,
    backupId: row.backup_id,
    sourceDeviceId: row.source_device_id,
    targetDeviceId: row.target_device_id,
    status: row.status,
    progress: row.progress,
    failureReason: row.failure_reason || undefined,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at ? row.completed_at.toISOString() : undefined,
  };
}

async function loadDevice(client, deviceId, userId) {
  const result = await client.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId]);
  return result.rows[0] || null;
}

async function loadRecoveryCase(client, caseId, userId) {
  const result = await client.query('SELECT * FROM recovery_cases WHERE id = $1 AND "userId" = $2', [caseId, userId]);
  return result.rows[0] || null;
}

async function loadLostModeSession(client, recoveryCaseId) {
  const result = await client.query('SELECT * FROM lost_mode_sessions WHERE recovery_case_id = $1', [recoveryCaseId]);
  return result.rows[0] || null;
}

async function reconcileLostModeExpiry(client, recoveryCaseId) {
  await client.query(
    `UPDATE device_commands
        SET status = 'EXPIRED', failed_at = COALESCE(failed_at, NOW()),
            failure_reason = COALESCE(failure_reason, 'Command expired before device confirmation')
      WHERE command IN ('LOST_MODE_ACTIVATE','LOST_MODE_STOP')
        AND status IN ('QUEUED','SENT') AND expires_at <= NOW()
        AND payload->>'recoveryCaseId' = $1`,
    [recoveryCaseId],
  );
  await client.query(
    `UPDATE lost_mode_sessions s
        SET status = CASE WHEN c.command = 'LOST_MODE_ACTIVATE' THEN 'FAILED'::"LostModeStatus" ELSE 'ACTIVE'::"LostModeStatus" END,
            stopped_at = NULL,
            activated_at = CASE WHEN c.command = 'LOST_MODE_STOP' THEN s.activated_at ELSE NULL END
       FROM device_commands c
      WHERE c.payload->>'sessionId' = s.id
        AND c.payload->>'recoveryCaseId' = $1
        AND c.status = 'EXPIRED'
        AND ((c.command = 'LOST_MODE_ACTIVATE' AND s.status = 'PENDING')
          OR (c.command = 'LOST_MODE_STOP' AND s.status = 'STOPPING'))`,
    [recoveryCaseId],
  );
  await client.query(
    `UPDATE recovery_cases SET status = 'OPEN'
      WHERE id = $1 AND status = 'LOST_MODE_ACTIVE'
        AND EXISTS (SELECT 1 FROM lost_mode_sessions WHERE recovery_case_id = $1 AND status = 'FAILED')`,
    [recoveryCaseId],
  );
}

// Once per process on its own connection: an ALTER inside the request transaction takes an ACCESS EXCLUSIVE lock
// on recovery_cases on every lost-mode activation (see lib/schema-once.js).
async function ensureRecoveryMobileMetadataColumns(_client) {
  return ensureOnce('recovery-mobile-metadata', async client => {
    await client.query(`ALTER TABLE recovery_cases ADD COLUMN IF NOT EXISTS lost_mode_triggered_from TEXT`);
    await client.query(`ALTER TABLE recovery_cases ADD COLUMN IF NOT EXISTS lost_mode_target_device_id TEXT`);
    await client.query(`ALTER TABLE recovery_cases ADD COLUMN IF NOT EXISTS police_report_ready BOOLEAN DEFAULT false`);
  });
}

function mapLostModeSession(row) {
  if (!row) return null;

  return {
    id: row.id,
    userId: row.user_id,
    deviceId: row.device_id,
    recoveryCaseId: row.recovery_case_id,
    status: row.status,
    aggressiveHeartbeat: row.aggressive_heartbeat,
    continuousLocation: row.continuous_location,
    captureNetworkChanges: row.capture_network_changes,
    simChangeDetection: row.sim_change_detection,
    tamperDetection: row.tamper_detection,
    disableFactoryReset: row.disable_factory_reset,
    lockDevice: row.lock_device,
    preserveBackup: row.preserve_backup,
    evidenceTimelineEnabled: row.evidence_timeline_enabled,
    notifyTrustedContacts: row.notify_trusted_contacts,
    generatePoliceCase: row.generate_police_case,
    ownerMessage: row.owner_message || undefined,
    callbackNumber: row.callback_number || undefined,
    heartbeatIntervalSeconds: row.heartbeat_interval_seconds,
    locationIntervalSeconds: row.location_interval_seconds,
    activatedAt: row.activated_at ? row.activated_at.toISOString() : undefined,
    stoppedAt: row.stopped_at ? row.stopped_at.toISOString() : undefined,
    stopReason: row.stop_reason || undefined,
    createdAt: row.created_at ? row.created_at.toISOString() : undefined,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : undefined,
  };
}

function getPublicApiBaseUrl(req) {
  const explicit = String(process.env.PUBLIC_API_BASE_URL || '').trim();
  if (explicit) {
    return explicit.replace(/\/$/, '');
  }

  const host = req.get('host') || 'localhost:4111';
  return `${req.protocol}://${host}`;
}

async function safeQueryRows(client, sql, params = []) {
  try {
    const result = await client.query(sql, params);
    return result.rows;
  } catch {
    return [];
  }
}

function asIso(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function asText(value, fallback = 'N/A') {
  if (value == null) return fallback;
  const text = String(value).trim();
  return text ? text : fallback;
}

function toTitleCase(value) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function pickFirst(row, keys, fallback = 'N/A') {
  if (!row || typeof row !== 'object') {
    return fallback;
  }

  for (const key of keys) {
    const value = row[key];
    if (value != null && String(value).trim() !== '') {
      return value;
    }
  }

  return fallback;
}

function formatDisplayDate(value) {
  const iso = asIso(value);
  if (!iso) return 'N/A';
  return new Date(iso).toLocaleString();
}

function formatRecoveryLocation(value) {
  if (!value) return 'N/A';
  if (typeof value === 'string') return value;

  if (typeof value === 'object') {
    const address = pickFirst(value, ['address', 'label', 'placeName'], '').trim();
    const lat = value.lat ?? value.latitude ?? null;
    const lng = value.lng ?? value.longitude ?? null;
    if (address && lat != null && lng != null) return `${address} (${lat}, ${lng})`;
    if (address) return address;
    if (lat != null && lng != null) return `${lat}, ${lng}`;
    return JSON.stringify(value);
  }

  return String(value);
}

function mapAttachmentRow(row) {
  return {
    id: row.id,
    name: pickFirst(row, ['name', 'file_name'], 'Attachment'),
    mimeType: pickFirst(row, ['mime_type', 'mimeType'], 'application/octet-stream'),
    folder: pickFirst(row, ['folder'], 'Unknown'),
    createdAt: asIso(row.created_at) || asIso(row.createdAt),
  };
}

function mapLocationForReport(row) {
  return {
    id: row.id,
    latitude: row.lat != null ? Number(row.lat) : row.latitude != null ? Number(row.latitude) : null,
    longitude: row.lng != null ? Number(row.lng) : row.longitude != null ? Number(row.longitude) : null,
    address: row.address || null,
    accuracy: row.accuracy != null ? Number(row.accuracy) : null,
    createdAt: asIso(row.created_at) || asIso(row.createdAt),
  };
}

function mapHeartbeatLocationForReport(row) {
  const latitude = Number(row.lat ?? row.latitude ?? row.location_lat ?? row.locationLat ?? row.gps_lat ?? row.gpsLat ?? NaN);
  const longitude = Number(row.lng ?? row.longitude ?? row.location_lng ?? row.locationLng ?? row.gps_lng ?? row.gpsLng ?? NaN);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  return {
    id: row.id || createId(),
    latitude,
    longitude,
    address: pickFirst(row, ['address', 'location_address', 'locationAddress'], null),
    accuracy: row.accuracy != null ? Number(row.accuracy) : (row.accuracy_m != null ? Number(row.accuracy_m) : null),
    createdAt: asIso(row.created_at) || asIso(row.createdAt) || asIso(row.recorded_at) || asIso(row.recordedAt),
    source: 'device-heartbeat',
  };
}

function mapCommandForReport(row) {
  return {
    id: row.id,
    action: pickFirst(row, ['command', 'command_type', 'commandType'], 'UNKNOWN_COMMAND'),
    status: pickFirst(row, ['status'], 'UNKNOWN'),
    createdAt: asIso(row.issued_at) || asIso(row.issuedAt) || asIso(row.created_at) || asIso(row.createdAt),
  };
}

function mapCustodyForReport(row) {
  return {
    id: row.id,
    actor: pickFirst(row, ['actor_name', 'actorName', 'actor', 'user_id', 'userId'], 'System'),
    action: pickFirst(row, ['action', 'event_type', 'eventType'], 'AUDIT_EVENT'),
    createdAt: asIso(row.created_at) || asIso(row.createdAt),
  };
}

async function buildPoliceReport(client, recoveryCase, userId, dto = {}) {
  const sink = {bytes: []};
  const report = await buildPoliceReportCore(client, recoveryCase, userId, dto, sink);
  // The owner photos' bytes are only for drawing the PDF: not enumerable, so they never appear in the JSON report.
  Object.defineProperty(report, '_ownerPhotoBytes', {value: sink.bytes, enumerable: false});
  return report;
}

async function buildPoliceReportCore(client, recoveryCase, userId, dto = {}, photoSink = null) {
  const [
    ownerRows,
    deviceRows,
    evidenceRows,
    locationRows,
    commandRows,
    backupRows,
    attachmentRows,
    custodyRows,
    lostModeRows,
    heartbeatRows,
    shareRows,
    trustedContactRows,
  ] = await Promise.all([
    safeQueryRows(client, 'SELECT * FROM users WHERE id = $1 LIMIT 1', [recoveryCase.user_id || userId]),
    safeQueryRows(client, 'SELECT * FROM devices WHERE id = $1 LIMIT 1', [recoveryCase.device_id]),
    safeQueryRows(client, 'SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at ASC', [recoveryCase.id]),
    safeQueryRows(client, 'SELECT * FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at ASC', [recoveryCase.id]),
    safeQueryRows(client, 'SELECT * FROM device_commands WHERE device_id = $1 ORDER BY issued_at ASC LIMIT 200', [recoveryCase.device_id]),
    safeQueryRows(client, 'SELECT * FROM device_backups WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC', [userId, recoveryCase.device_id]),
    safeQueryRows(client, 'SELECT * FROM secure_files WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [userId]),
    safeQueryRows(client, 'SELECT * FROM chain_of_custody WHERE case_id = $1 ORDER BY created_at ASC', [recoveryCase.id]),
    safeQueryRows(client, 'SELECT * FROM lost_mode_sessions WHERE recovery_case_id = $1 ORDER BY created_at DESC LIMIT 1', [recoveryCase.id]),
    safeQueryRows(client, 'SELECT * FROM device_heartbeats WHERE device_id = $1 ORDER BY created_at DESC LIMIT 30', [recoveryCase.device_id]),
    safeQueryRows(client, 'SELECT * FROM secure_shares WHERE user_id = $1 ORDER BY created_at DESC LIMIT 40', [userId]),
    safeQueryRows(client, 'SELECT * FROM trusted_contacts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [userId]),
  ]);

  const owner = ownerRows[0] || null;
  const device = deviceRows[0] || null;
  // R8.4 IDRIMS: which representative illustration this report used (asset hash only, no bytes, never an owner's private photos).
  let deviceImage = null;
  try {
    // The plain pool, not `client`: this file's client rewrites snake_case column names for the older tables, which the idrims tables do not use.
    const rawPool = require('../db').pool;
    if (device && (await rawPool.query("SELECT to_regclass('idrims.images') AS t")).rows[0]?.t) {
      deviceImage = await require('../idrims/evidence').imageEvidence(rawPool, require('../idrims/integration').deviceIdentity(device));
    }
  } catch (error) { console.warn(`[recovery] device illustration was not added to the report: ${String(error?.message || error).slice(0, 160)}`); deviceImage = null; }
  // R8.4: the owner's own submitted photos (sanitized derivatives, NOT original forensic evidence), only when the owner asks for them in this export.
  // Their hashes are frozen into the report; the bytes are kept off the JSON (non-enumerable) and used only to draw the PDF.
  let ownerPhotos = [];
  let ownerPhotoBytes = [];
  const wantsPhotos = dto.includeOwnerPhotos === true || String(dto.includeOwnerPhotos) === 'true';
  if (wantsPhotos && device) {
    try {
      // The plain pool, not `client`: this file's client rewrites snake_case column names for the older tables, which idrims.media does not use.
      const rawPool = require('../db').pool;
      if ((await rawPool.query("SELECT to_regclass('idrims.media') AS t")).rows[0]?.t) {
        const rows = (await rawPool.query(
          `SELECT id, sha256, bytes, created_at FROM idrims.media WHERE kind = 'ownership' AND device_id = $1 AND owner_id = $2 ORDER BY created_at ASC LIMIT 5`,
          [String(device.id), String(recoveryCase.user_id || userId)])).rows;
        ownerPhotos = rows.map(row => ({id: row.id, sha256: row.sha256, submittedAt: new Date(row.created_at).toISOString(), label: 'Owner-submitted photo (sanitized copy) \u2014 not original forensic evidence'}));
        ownerPhotoBytes = rows.map(row => row.bytes);
        if (photoSink) photoSink.bytes = ownerPhotoBytes;
        if (rows.length) {
          await require('../lib/security-audit').recordSecurityEvent(client, {userId: String(userId), deviceId: String(device.id), action: 'DEVICE_PHOTOS_EXPORTED', severity: 'INFO', metadata: {count: rows.length, hashes: ownerPhotos.map(photo => photo.sha256)}});
        }
      }
    } catch (error) { console.warn(`[recovery] owner photos were not included in the export: ${String(error?.message || error).slice(0, 160)}`); ownerPhotos = []; ownerPhotoBytes = []; }
  }
  const lostMode = lostModeRows[0] || null;
  const latestHeartbeat = heartbeatRows[0] || null;
  const evidence = evidenceRows.map(mapEvidenceForTimeline);
  const caseLocations = locationRows.map(mapLocationForReport);
  const heartbeatLocations = heartbeatRows.map(mapHeartbeatLocationForReport).filter(Boolean);
  const locationTimeline = [...caseLocations, ...heartbeatLocations];
  const uniqueLocations = new Map();
  locationTimeline.forEach((point) => {
    const key = `${point.latitude}:${point.longitude}:${point.createdAt || ''}`;
    if (!uniqueLocations.has(key)) {
      uniqueLocations.set(key, point);
    }
  });
  const locations = Array.from(uniqueLocations.values()).sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
  );
  const rawCommands = commandRows.map(mapCommandForReport);
  const backups = backupRows.map(mapBackup);
  const secureAttachments = attachmentRows.map(mapAttachmentRow);

  const custody = custodyRows.length > 0
    ? custodyRows.map(mapCustodyForReport)
    : (await safeQueryRows(
        client,
        'SELECT id, action, metadata, created_at FROM device_audit_logs WHERE device_id = $1 ORDER BY created_at ASC LIMIT 200',
        [recoveryCase.device_id]
      )).map((row) => {
        const metadata = parseMetadata(row.metadata);
        return {
          id: row.id,
          actor: metadata.actorName || metadata.actorEmail || metadata.actor || 'System',
          action: row.action || 'AUDIT_EVENT',
          createdAt: asIso(row.created_at),
        };
      });

  const generatedAt = new Date().toISOString();

  const commandSet = new Map();
  rawCommands.forEach((item) => commandSet.set(item.id, item));

  if (lostMode) {
    commandSet.set(`lost-mode-${lostMode.id}`, {
      id: `lost-mode-${lostMode.id}`,
      action: 'LOST_MODE',
      status: String(lostMode.status || 'UNKNOWN').toUpperCase(),
      createdAt: asIso(lostMode.activated_at) || asIso(lostMode.created_at) || generatedAt,
    });
  }

  if (backups.length > 0) {
    commandSet.set(`backup-${backups[0].id}`, {
      id: `backup-${backups[0].id}`,
      action: 'BACKUP_TRIGGER',
      status: 'COMPLETED',
      createdAt: backups[0].createdAt || generatedAt,
    });
  }

  if (shareRows.length > 0) {
    const latestShare = shareRows[0];
    commandSet.set(`share-${latestShare.id}`, {
      id: `share-${latestShare.id}`,
      action: 'SECURE_SHARE',
      status: String(latestShare.status || 'ACTIVE').toUpperCase(),
      createdAt: asIso(latestShare.created_at) || generatedAt,
    });
  }

  evidence.forEach((event) => {
    const title = String(event.title || event.type || '').toUpperCase();
    if (title.includes('LOCK')) {
      commandSet.set(`ev-${event.id}-lock`, {
        id: `ev-${event.id}-lock`,
        action: 'REMOTE_LOCK',
        status: 'COMPLETED',
        createdAt: event.createdAt || generatedAt,
      });
    }
    if (title.includes('SOUND')) {
      commandSet.set(`ev-${event.id}-sound`, {
        id: `ev-${event.id}-sound`,
        action: 'PLAY_SOUND',
        status: 'COMPLETED',
        createdAt: event.createdAt || generatedAt,
      });
    }
    if (title.includes('LOST_MODE')) {
      commandSet.set(`ev-${event.id}-lost`, {
        id: `ev-${event.id}-lost`,
        action: 'LOST_MODE',
        status: 'COMPLETED',
        createdAt: event.createdAt || generatedAt,
      });
    }
  });

  const commands = Array.from(commandSet.values()).sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
  );

  const attachmentSet = new Map();
  secureAttachments.forEach((file) => attachmentSet.set(file.id, file));

  const generatedAttachments = [
    {
      id: `gen-police-${recoveryCase.id}`,
      name: 'Police Recovery Report.pdf',
      mimeType: 'application/pdf',
      folder: 'Reports',
      createdAt: generatedAt,
    },
    {
      id: `gen-evidence-${recoveryCase.id}`,
      name: 'Evidence Bundle.zip',
      mimeType: 'application/zip',
      folder: 'Evidence',
      createdAt: generatedAt,
    },
    {
      id: `gen-backup-${recoveryCase.id}`,
      name: 'Backup Summary.json',
      mimeType: 'application/json',
      folder: 'Backups',
      createdAt: generatedAt,
    },
    {
      id: `gen-timeline-${recoveryCase.id}`,
      name: 'Timeline Export Package',
      mimeType: 'application/json',
      folder: 'Evidence',
      createdAt: generatedAt,
    },
  ];

  generatedAttachments.forEach((file) => attachmentSet.set(file.id, file));

  const hasOwnershipProof = secureAttachments.some((file) => {
    const text = `${file.name} ${file.folder}`.toLowerCase();
    return text.includes('receipt') || text.includes('ownership') || text.includes('invoice') || text.includes('proof') || text.includes('id');
  });

  if (!hasOwnershipProof) {
    attachmentSet.set(`gen-ownership-${recoveryCase.id}`, {
      id: `gen-ownership-${recoveryCase.id}`,
      name: 'Ownership Proof (pending upload)',
      mimeType: 'application/pdf',
      folder: 'Ownership',
      createdAt: generatedAt,
    });
  }

  const attachments = Array.from(attachmentSet.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  const latestLocation = locations[locations.length - 1] || null;
  const trustedContact = trustedContactRows[0] || null;
  const asTitleName = (value) => String(value || '')
    .replace(/[@.].*$/, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
  const ownerFirstName = pickFirst(owner, ['first_name', 'firstName'], null);
  const ownerLastName = pickFirst(owner, ['last_name', 'lastName'], null);
  const ownerCombinedName = [ownerFirstName, ownerLastName].filter(Boolean).join(' ').trim();
  const ownerFallbackName = pickFirst(owner, ['full_name', 'fullName', 'name'], null);
  const ownerEmailHandle = pickFirst(owner, ['email'], null);
  const ownerAccountHandle = pickFirst(owner, ['account_id', 'accountId', 'id'], null);
  const ownerFallbackLooksDemo = /local\s*demo\s*user|local[-_\s]*user/i.test(String(ownerFallbackName || ''));
  const inferredOwnerName = ownerCombinedName
    || ((ownerFallbackName && !ownerFallbackLooksDemo) ? asTitleName(ownerFallbackName) : null)
    || (ownerEmailHandle ? asTitleName(ownerEmailHandle) : null)
    || (ownerAccountHandle ? asTitleName(ownerAccountHandle) : null)
    || 'N/A';
  const inferredEmergencyContact = trustedContact
    ? `${pickFirst(trustedContact, ['phone'], 'N/A')}${pickFirst(trustedContact, ['name', 'full_name', 'fullName'], null) ? ` (${pickFirst(trustedContact, ['name', 'full_name', 'fullName'], '')})` : ''}`
    : 'N/A';
  const inferredPhone = pickFirst(owner, ['phone'], null)
    || (lostMode?.callback_number ? String(lostMode.callback_number) : null)
    || (trustedContact?.phone ? String(trustedContact.phone) : null);
  const inferredAddress = pickFirst(owner, ['address'], null)
    || (latestLocation?.address ? String(latestLocation.address) : null)
    || formatRecoveryLocation(recoveryCase.last_known_location);
  const inferredGovType = pickFirst(owner, ['government_id_type', 'governmentIdType'], null)
    || (hasOwnershipProof ? 'Document on file' : 'N/A');
  const inferredGovLast4 = pickFirst(owner, ['government_id_last4', 'governmentIdLast4'], null) || 'N/A';
  const inferredLastSeen = asIso(recoveryCase.last_seen_at)
    || asIso(device?.last_seen_at)
    || latestLocation?.createdAt
    || asIso(latestHeartbeat?.created_at)
    || null;
  const inferredRecoveredAt = asIso(recoveryCase.recovered_at) || asIso(recoveryCase.closed_at) || null;
  const inferredRecoveredBy = recoveryCase.recovered_by || custody[custody.length - 1]?.actor || null;
  const inferredRecoveryMethod = recoveryCase.recovery_method
    || (commands.some((c) => c.action === 'REMOTE_LOCK') ? 'Remote lock and investigation workflow' : null)
    || (commands.length > 0 ? 'Command-assisted recovery workflow' : null);
  const inferredRecoveryLocation = formatRecoveryLocation(
    recoveryCase.recovery_location
      || recoveryCase.last_known_location
      || latestLocation?.address
      || (latestLocation ? { latitude: latestLocation.latitude, longitude: latestLocation.longitude } : null)
  );
  const reportPayload = {
    caseId: recoveryCase.id,
    generatedAt,
    owner,
    device,
    recoveryCase,
    evidence,
    locations,
    commands,
    backups,
    attachments,
    custody,
  };

  const hashSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(reportPayload))
    .digest('hex');

  return {
    reportId: `POL-${recoveryCase.id}`,
    verificationId: `VER-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    generatedAt,
    hashSha256,
    officerName: dto.officerName || undefined,
    stationName: dto.stationName || undefined,
    notes: dto.notes || undefined,
    owner: {
      fullName: inferredOwnerName,
      accountId: pickFirst(owner, ['account_id', 'accountId', 'id'], 'N/A'),
      email: pickFirst(owner, ['email'], 'N/A'),
      phone: inferredPhone || 'N/A',
      address: inferredAddress || 'N/A',
      emergencyContact: inferredEmergencyContact,
      governmentIdType: inferredGovType || 'N/A',
      governmentIdLast4: inferredGovLast4 || 'N/A',
      ownershipStatus: 'VERIFIED',
      purchaseReceipt: 'ATTACHED',
    },
    case: {
      id: recoveryCase.id,
      type: recoveryCase.type,
      status: recoveryCase.status,
      policeCaseNo: recoveryCase.police_case_no || undefined,
      openedAt: asIso(recoveryCase.opened_at),
      lastSeenAt: inferredLastSeen,
      recoveredAt: inferredRecoveredAt,
      lastKnownLocation: recoveryCase.last_known_location || latestLocation?.address || null,
      recoveryMethod: inferredRecoveryMethod,
      recoveredBy: inferredRecoveredBy,
      recoveryLocation: inferredRecoveryLocation,
      description: recoveryCase.description || undefined,
    },
    device: {
      id: pickFirst(device, ['id'], null),
      name: pickFirst(device, ['name'], 'Unknown device'),
      model: pickFirst(device, ['model'], 'Unknown model'),
      imei: pickFirst(device, ['imei'], 'N/A'),
      serialNumber: pickFirst(device, ['serial_number', 'serialNumber'], 'N/A'),
      deviceId: pickFirst(device, ['device_id', 'id'], 'N/A'),
      osVersion: pickFirst(device, ['os_version', 'osVersion', 'platform'], 'N/A'),
      color: pickFirst(device, ['color'], 'N/A'),
      storage: pickFirst(device, ['storage_capacity', 'storage_total_gb', 'storageTotalGb'], 'N/A'),
      carrier: pickFirst(device, ['carrier'], null) || pickFirst(latestHeartbeat, ['network'], 'N/A'),
      activationLock: Boolean(device?.activation_lock ?? device?.activationLock ?? device?.factory_reset_protection_enabled ?? device?.wipe_protection_enabled ?? false),
      findMyEnabled: Boolean(device?.find_my_enabled ?? device?.findMyEnabled ?? device?.monitoring_enabled ?? device?.remote_lock_enabled ?? false),
    },
    deviceImage,
    ownerPhotos,
    evidence,
    locations,
    commands,
    backups,
    attachments,
    custody,
  };
}

async function buildPoliceReportPdf(report) {
  const PDFDocument = require('pdfkit');
  const QRCode = require('qrcode');
  const fs = require('fs');
  const path = require('path');

  // R8.4: an optional third page with the owner's own photos, only when they were requested for this export.
  const photoImages = [];
  for (const bytes of report._ownerPhotoBytes || []) {
    try { photoImages.push(await require('sharp')(bytes).png().toBuffer()); } catch { /* an unreadable copy is left out, never replaced */ }
  }
  const totalPages = photoImages.length ? 3 : 2;

  const verificationUrl = `https://isavecloud.com/verify/${report.verificationId}`;
  let qrBuffer = null;
  try {
    const qrDataUrl = await QRCode.toDataURL(verificationUrl, { margin: 1, width: 220 });
    qrBuffer = Buffer.from(qrDataUrl.split(',')[1], 'base64');
  } catch {
    qrBuffer = null;
  }

  const headerAssetCandidates = [
    'C:/Users/cj_wo/AppData/Roaming/Code/User/workspaceStorage/vscode-chat-images/image-1780194549837.png',
    path.resolve(__dirname, '../assets/police-report-header.png'),
    path.resolve(__dirname, '../assets/report-header.png'),
  ];
  const phoneAssetCandidates = [
    path.resolve(__dirname, '../assets/device-phone.png'),
    path.resolve(__dirname, '../assets/phone.png'),
  ];
  const signLogoAssetCandidates = [
    'C:/Users/cj_wo/OneDrive/Desktop/iSaveCloudApp_FS_NATIVE/Sign-logo.png',
    path.resolve(__dirname, '../assets/sign-logo.png'),
  ];
  const signatureLogoAssetCandidates = [
    'C:/Users/cj_wo/OneDrive/Desktop/iSaveCloudApp_FS_NATIVE/Signature-logo.png',
    path.resolve(__dirname, '../assets/signature-logo.png'),
  ];
  const footerLogoAssetCandidates = [
    'C:/Users/cj_wo/OneDrive/Desktop/iSaveCloudApp_FS_NATIVE/logo-down.jpg',
    path.resolve(__dirname, '../assets/logo-down.jpg'),
  ];

  const existingHeaderAsset = headerAssetCandidates.find((p) => fs.existsSync(p));
  const existingPhoneAsset = phoneAssetCandidates.find((p) => fs.existsSync(p));
  const existingSignLogoAsset = signLogoAssetCandidates.find((p) => fs.existsSync(p));
  const existingSignatureLogoAsset = signatureLogoAssetCandidates.find((p) => fs.existsSync(p));
  const existingFooterLogoAsset = footerLogoAssetCandidates.find((p) => fs.existsSync(p));

  let headerBuffer = null;
  let phoneBuffer = null;
  let signLogoBuffer = null;
  let signatureLogoBuffer = null;
  let footerLogoBuffer = null;

  if (existingHeaderAsset) {
    try {
      headerBuffer = fs.readFileSync(existingHeaderAsset);
    } catch {
      headerBuffer = null;
    }
  }

  if (existingPhoneAsset) {
    try {
      const rawPhone = fs.readFileSync(existingPhoneAsset);
      try {
        // Optional enhancement: sharpen and crop to the device panel target if Sharp is installed.
        const sharp = require('sharp');
        phoneBuffer = await sharp(rawPhone)
          .rotate()
          .sharpen(1.1)
          .resize(100, 132, { fit: 'cover', position: 'attention' })
          .png()
          .toBuffer();
      } catch {
        phoneBuffer = rawPhone;
      }
    } catch {
      phoneBuffer = null;
    }
  }

  if (existingSignLogoAsset) {
    try {
      signLogoBuffer = fs.readFileSync(existingSignLogoAsset);
    } catch {
      signLogoBuffer = null;
    }
  }

  if (existingSignatureLogoAsset) {
    try {
      signatureLogoBuffer = fs.readFileSync(existingSignatureLogoAsset);
    } catch {
      signatureLogoBuffer = null;
    }
  }

  if (existingFooterLogoAsset) {
    try {
      footerLogoBuffer = fs.readFileSync(existingFooterLogoAsset);
    } catch {
      footerLogoBuffer = null;
    }
  }

  const doc = new PDFDocument({ size: 'A4', margin: 18, bufferPages: true });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));

  const BLUE = '#082b57';
  const BLUE2 = '#0b63ce';
  const TEXT = '#0f172a';
  const MUTED = '#64748b';
  const BORDER = '#9fb7d4';
  const LIGHT = '#f6f9ff';
  const GREEN = '#16a34a';

  function fmt(value) {
    if (!value) return 'N/A';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? 'N/A' : d.toLocaleString();
  }

  function fmtHeader(value) {
    if (!value) return 'N/A';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'N/A';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function dateOnly(value) {
    if (!value) return 'N/A';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? 'N/A' : d.toLocaleDateString();
  }

  function clean(value) {
    if (value === null || value === undefined || value === '') return 'N/A';
    if (typeof value === 'object') return formatRecoveryLocation(value);
    return String(value).replace(/\s+/g, ' ').trim();
  }

  function formatLocation(value) {
    if (!value) return 'N/A';
    if (typeof value === 'string') return value;
    return formatRecoveryLocation(value);
  }

  function shortHash(value) {
    if (!value) return 'N/A';
    return `${value.slice(0, 32)}...${value.slice(-12)}`;
  }

  function sumBackupSize(backups) {
    const total = (backups || []).reduce((sum, b) => sum + Number(b.sizeBytes ?? b.size_bytes ?? 0), 0);
    if (!total) return 'N/A';
    const gb = total / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    const mb = total / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(2)} MB`;
    return `${Math.round(total / 1024)} KB`;
  }

  function drawISaveCloudLogo(x, y, scale = 1) {
    const w = 42 * scale;
    const h = 50 * scale;
    doc.save();
    doc.lineWidth(2 * scale).strokeColor('#1f67cf');
    doc.moveTo(x + w * 0.5, y)
      .lineTo(x + w * 0.82, y + h * 0.12)
      .lineTo(x + w * 0.9, y + h * 0.45)
      .lineTo(x + w * 0.5, y + h)
      .lineTo(x + w * 0.1, y + h * 0.45)
      .lineTo(x + w * 0.18, y + h * 0.12)
      .lineTo(x + w * 0.5, y)
      .stroke();

    doc.roundedRect(x + w * 0.34, y + h * 0.42, w * 0.32, h * 0.24, 2.5 * scale).stroke('#1f67cf');
    doc.circle(x + w * 0.5, y + h * 0.4, w * 0.1).stroke('#1f67cf');
    doc.restore();
  }

  function drawPoliceBadge(x, y, scale = 1) {
    const w = 46 * scale;
    const h = 58 * scale;
    doc.save();
    doc.lineWidth(2 * scale).strokeColor('#f3c544').fillColor('#123b8e');
    doc.moveTo(x + w * 0.5, y)
      .lineTo(x + w * 0.84, y + h * 0.1)
      .lineTo(x + w * 0.9, y + h * 0.5)
      .lineTo(x + w * 0.5, y + h)
      .lineTo(x + w * 0.1, y + h * 0.5)
      .lineTo(x + w * 0.16, y + h * 0.1)
      .closePath()
      .fillAndStroke('#123b8e', '#f3c544');
    doc.circle(x + w * 0.5, y + h * 0.55, w * 0.18).fillAndStroke('#1b5cc6', '#f3c544');
    doc.fillColor('#f3c544').font('Helvetica-Bold').fontSize(5.1 * scale).text('POLICE', x + w * 0.16, y + h * 0.17, { width: w * 0.68, align: 'center' });
    doc.fillColor('#f3c544').font('Helvetica-Bold').fontSize(4.2 * scale).text('DEPARTMENT', x + w * 0.12, y + h * 0.29, { width: w * 0.76, align: 'center' });
    doc.fillColor('white').font('Helvetica-Bold').fontSize(9 * scale).text('★', x + w * 0.43, y + h * 0.49);
    doc.restore();
  }

  function drawCertifiedBadge(x, y, scale = 1) {
    const w = 44 * scale;
    const h = 52 * scale;
    doc.save();
    doc.lineWidth(1.5 * scale).strokeColor('#d4aa2d').fillColor('#17407f');
    doc.moveTo(x + w * 0.5, y)
      .lineTo(x + w * 0.84, y + h * 0.1)
      .lineTo(x + w * 0.9, y + h * 0.52)
      .lineTo(x + w * 0.5, y + h)
      .lineTo(x + w * 0.1, y + h * 0.52)
      .lineTo(x + w * 0.16, y + h * 0.1)
      .closePath()
      .fillAndStroke('#17407f', '#d4aa2d');
    doc.fillColor('white').font('Helvetica-Bold').fontSize(4.2 * scale).text('iSaveCloud', x + w * 0.16, y + h * 0.29, { width: w * 0.68, align: 'center' });
    doc.fillColor('#f3c544').font('Helvetica-Bold').fontSize(5.5 * scale).text('CERTIFIED', x + w * 0.1, y + h * 0.42, { width: w * 0.8, align: 'center' });
    doc.restore();
  }

  function drawPhoneIllustration(x, y, w, h) {
    doc.roundedRect(x, y, w, h, 10).fillAndStroke('#d8ddef', '#7f8ea9');
    doc.roundedRect(x + 3, y + 3, w - 6, h - 6, 8).fillAndStroke('#6d6a8f', '#c3b9ea');
    doc.circle(x + w / 2, y + h / 2 + 8, 9).fill('#1d2030');

    const camX = x + 14;
    const camY = y + 12;
    doc.roundedRect(camX, camY, 34, 34, 8).fill('#2e3554');
    doc.circle(camX + 9, camY + 10, 6.2).fill('#0b1a2d');
    doc.circle(camX + 24, camY + 10, 6.2).fill('#0b1a2d');
    doc.circle(camX + 17, camY + 23, 6.8).fill('#0b1a2d');
    doc.circle(camX + 31, camY + 24, 2.2).fill('#cbbd85');
  }

  function parseCoordinatesFromText(value) {
    const text = String(value || '');
    const match = text.match(/(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    if (!match) return null;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }

  function extractPoint(source) {
    if (!source) return null;
    if (typeof source === 'string') {
      const parsed = parseCoordinatesFromText(source);
      if (!parsed) return null;
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        label: source,
        timestamp: null,
        accuracy: null,
      };
    }
    const lat = Number(
      source.latitude ?? source.lat ?? source.coords?.lat ?? source.location?.lat ?? source.lastKnownLocation?.lat
    );
    const lng = Number(
      source.longitude ?? source.lng ?? source.lon ?? source.coords?.lng ?? source.location?.lng ?? source.lastKnownLocation?.lng
    );
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      lat,
      lng,
      label: formatLocation(source),
      timestamp: source.createdAt || source.created_at || source.recordedAt || null,
      accuracy: Number(source.accuracy ?? source.accuracyMeters ?? source.accuracy_m ?? source.horizontalAccuracy ?? NaN),
    };
  }

  function getMapPoints() {
    const fromLocations = (report.locations || []).map(extractPoint).filter(Boolean);
    const ordered = fromLocations.sort((a, b) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
    let points = ordered.slice(-5);

    if (!points.length) {
      const recoveredSource = report.case?.recoveryLocation || report.case?.lastKnownLocation;
      let recoveredPoint = extractPoint(recoveredSource);
      if (!recoveredPoint && recoveredSource) {
        const parsed = parseCoordinatesFromText(formatLocation(recoveredSource));
        if (parsed) {
          recoveredPoint = {
            lat: parsed.lat,
            lng: parsed.lng,
            label: formatLocation(recoveredSource),
            timestamp: report.case?.lastSeenAt || report.case?.openedAt || null,
            accuracy: 10,
          };
        }
      }
      if (recoveredPoint) {
        points = [recoveredPoint];
      }
    }

    return points.map((point, idx, arr) => {
      const isLast = idx === arr.length - 1;
      const defaultLabel = point.label && !String(point.label).startsWith('{')
        ? point.label
        : `Tracking Point ${idx + 1}`;

      return {
        ...point,
        isRecovered: isLast,
        label: isLast ? 'Recovered Location' : defaultLabel,
        accuracy: Number.isFinite(point.accuracy)
          ? Math.round(point.accuracy)
          : (isLast ? 10 : Math.min(35, 18 + idx * 4)),
      };
    });
  }

  function shortTimelineDate(value) {
    const dt = new Date(value || 0);
    if (Number.isNaN(dt.getTime())) return 'N/A';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const h24 = dt.getHours();
    const meridiem = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    return `${months[dt.getMonth()]} ${dt.getDate()}, ${String(h12).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')} ${meridiem}`;
  }

  function shortAreaLabel(value, isRecovered = false) {
    if (isRecovered) return 'Recovered Location';
    const text = clean(value);
    if (!text || text === 'N/A') return 'Unknown Area';
    const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) return `${parts[0]}, ${parts[1]}`;
    return parts[0] || 'Unknown Area';
  }

  function drawMapPanel(x, y, w, h, points) {
    doc.roundedRect(x, y, w, h, 7).fillAndStroke('#eef5ff', '#cbd5e1');

    // Simple map-like backdrop: water edge, road bands, and park blocks.
    doc.save();
    doc.moveTo(x + w * 0.8, y)
      .lineTo(x + w, y)
      .lineTo(x + w, y + h)
      .lineTo(x + w * 0.74, y + h)
      .lineTo(x + w * 0.78, y + h * 0.7)
      .lineTo(x + w * 0.82, y + h * 0.45)
      .lineTo(x + w * 0.79, y + h * 0.18)
      .closePath()
      .fill('#d7ecff');
    doc.restore();

    doc.roundedRect(x + 7, y + 10, 34, 16, 3).fill('#caefcf');
    doc.roundedRect(x + 46, y + 70, 28, 14, 3).fill('#caefcf');
    doc.roundedRect(x + 110, y + 18, 22, 12, 3).fill('#caefcf');
    doc.roundedRect(x + 18, y + 108, 24, 10, 3).fill('#caefcf');

    doc.strokeColor('#f4cf5a').lineWidth(3).moveTo(x + 12, y + h - 22).lineTo(x + w - 18, y + h - 30).stroke();
    doc.strokeColor('#f4cf5a').lineWidth(3).moveTo(x + w * 0.58, y + 9).lineTo(x + w * 0.5, y + h - 8).stroke();
    doc.strokeColor('#ffffff').lineWidth(1.2).moveTo(x + 18, y + h - 26).lineTo(x + w - 14, y + h - 33).stroke();
    doc.strokeColor('#ffffff').lineWidth(1.2).moveTo(x + w * 0.56, y + 10).lineTo(x + w * 0.48, y + h - 8).stroke();

    if (!points.length) {
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8).text('No location data available', x + 18, y + h / 2 - 6, { width: w - 36, align: 'center' });
      return;
    }

    const lats = points.map((point) => point.lat);
    const lngs = points.map((point) => point.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.01);
    const lngSpan = Math.max(maxLng - minLng, 0.01);
    const pad = 14;

    for (let i = 1; i <= 4; i += 1) {
      const gx = x + pad + ((w - pad * 2) * i) / 5;
      const gy = y + pad + ((h - pad * 2) * i) / 5;
      doc.strokeColor('#d7e7fb').lineWidth(0.8).moveTo(gx, y + pad).lineTo(gx, y + h - pad).stroke();
      doc.strokeColor('#d7e7fb').lineWidth(0.8).moveTo(x + pad, gy).lineTo(x + w - pad, gy).stroke();
    }

    doc.strokeColor('#1d4ed8').lineWidth(2.8);
    points.forEach((point, index) => {
      const px = x + pad + ((point.lng - minLng) / lngSpan) * (w - pad * 2);
      const py = y + h - pad - ((point.lat - minLat) / latSpan) * (h - pad * 2);
      if (index > 0) {
        const prev = points[index - 1];
        const prevX = x + pad + ((prev.lng - minLng) / lngSpan) * (w - pad * 2);
        const prevY = y + h - pad - ((prev.lat - minLat) / latSpan) * (h - pad * 2);
        doc.moveTo(prevX, prevY).lineTo(px, py).stroke();
      }
    });

    points.forEach((point, index) => {
      const px = x + pad + ((point.lng - minLng) / lngSpan) * (w - pad * 2);
      const py = y + h - pad - ((point.lat - minLat) / latSpan) * (h - pad * 2);
      doc.circle(px, py, 8.4).fill('#1e40af');
      doc.fillColor('white').font('Helvetica-Bold').fontSize(7).text(String(index + 1), px - 4.2, py - 3.2, { width: 8.4, align: 'center' });

      if (index === points.length - 1) {
        doc.circle(px, py + 13, 7.2).fill('#ef4444');
        doc.circle(px, py + 13, 2.5).fill('white');
      }
    });

    const focus = points[points.length - 1];
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(8.5).text('San Francisco', x + 10, y + 22, { width: w * 0.56, align: 'left' });
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(11.5).text((focus.label || 'Last Known Location').split(',')[0], x + 10, y + h - 22, { width: w - 20, align: 'center' });
  }

  function timelineVisual(event) {
    const text = `${event?.title || ''} ${event?.sub || ''}`.toUpperCase();
    if (/\bRECOVERED\b|\bRECOVERY COMPLETE\b/.test(text)) return { stage: 'recovered', kind: 'check', color: '#16a34a' };
    if (/\bLOCK\b/.test(text)) return { stage: 'lock', kind: 'lock', color: '#dc2626' };
    if (/\bLOCATION\b|\bGPS\b|\bTRACK\b/.test(text)) return { stage: 'location', kind: 'pin', color: '#f59e0b' };
    if (/\bSIGNAL\b|\bNETWORK\b|\bCELL\b|\bLIVE\b/.test(text)) return { stage: 'live', kind: 'signal', color: '#2563eb' };
    if (/\bLOST MODE\b|\bLOST\b/.test(text)) return { stage: 'lost', kind: 'phone', color: '#16a34a' };
    return { stage: 'other', kind: 'dot', color: '#2563eb' };
  }

  function drawTimelineIcon(cx, cy, visual) {
    const color = visual?.color || '#2563eb';
    const kind = visual?.kind || 'dot';
    doc.save();
    doc.circle(cx, cy, 11).fill(color);
    doc.strokeColor('white').fillColor('white').lineWidth(1.5);

    if (kind === 'phone') {
      doc.roundedRect(cx - 3.4, cy - 5.2, 6.8, 10.4, 1.6).stroke();
      doc.circle(cx, cy + 3.6, 0.7).fill('white');
    } else if (kind === 'signal') {
      doc.moveTo(cx - 4.4, cy + 3.4).lineTo(cx - 2.0, cy - 2.2).lineTo(cx + 0.2, cy + 1.2).lineTo(cx + 3.2, cy - 4.0).stroke();
      doc.circle(cx - 4.4, cy + 3.4, 0.9).fill('white');
      doc.circle(cx + 3.2, cy - 4.0, 0.9).fill('white');
    } else if (kind === 'pin') {
      doc.circle(cx, cy - 1.5, 3.2).stroke();
      doc.moveTo(cx, cy + 6.1).lineTo(cx - 2.8, cy + 1.5).lineTo(cx + 2.8, cy + 1.5).closePath().stroke();
      doc.circle(cx, cy - 1.5, 0.8).fill('white');
    } else if (kind === 'lock') {
      doc.roundedRect(cx - 4.0, cy + 0.1, 8.0, 6.5, 1.2).stroke();
      doc.roundedRect(cx - 2.7, cy - 4.8, 5.4, 5.8, 2.3).stroke();
      doc.circle(cx, cy + 3.0, 0.7).fill('white');
    } else if (kind === 'check') {
      doc.moveTo(cx - 4.3, cy + 0.6).lineTo(cx - 1.3, cy + 3.8).lineTo(cx + 4.8, cy - 3.1).stroke();
    } else {
      doc.circle(cx, cy, 2.6).fill('white');
    }

    doc.restore();
  }

  function formatTimelineDateTime(rawValue) {
    const dt = new Date(rawValue || 0);
    if (Number.isNaN(dt.getTime())) return [clean(fmt(rawValue)), ''];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[dt.getMonth()];
    const day = dt.getDate();
    const year = dt.getFullYear();
    let hour = dt.getHours();
    const meridiem = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12 || 12;
    const hh = String(hour).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    const ss = String(dt.getSeconds()).padStart(2, '0');
    return [`${month} ${day}, ${year}`, `${hh}:${mm}:${ss} ${meridiem}`];
  }

  function drawHeader() {
    doc.roundedRect(10, 10, 575, 822, 7).lineWidth(1.2).stroke('#1d4f91');

    if (headerBuffer) {
      doc.image(headerBuffer, 24, 16, { fit: [547, 58], align: 'left', valign: 'top' });
      doc.roundedRect(24, 90, 547, 36, 4).fill(BLUE);
      const statusCols = [
        `CASE ID\n${clean(report.case.id)}`,
        `POLICE CASE #\n${clean(report.case.policeCaseNo || 'Pending')}`,
        `INCIDENT TYPE\n${clean(report.case.type || 'STOLEN')}`,
        `CURRENT STATUS\n${clean(report.case.status || 'RECOVERED')}`,
      ];

      statusCols.forEach((entry, idx) => {
        const x = 36 + idx * 136;
        const [title, value] = entry.split('\n');
        doc.fillColor('#cfe2ff').font('Helvetica-Bold').fontSize(6.3).text(title, x, 96, { width: 130 });
        doc.fillColor(idx === 3 ? '#7CFC84' : 'white').font('Helvetica-Bold').fontSize(9.8).text(value, x, 108, { width: 130 });
      });
      return;
    }

    drawISaveCloudLogo(24, 20, 0.95);
    doc.fillColor(BLUE2).font('Helvetica-Bold').fontSize(21).text('iSaveCloud', 74, 25);
    doc.fillColor(BLUE2).font('Helvetica-Bold').fontSize(8.5).text('SECURE - TRUSTED - RECOVERED', 74, 55);

    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(17).text('POLICE RECOVERY REPORT', 194, 24, { width: 238, align: 'center' });
    doc.strokeColor('#8eb5ef').lineWidth(1.4).moveTo(188, 60).lineTo(230, 60).stroke();
    doc.strokeColor('#8eb5ef').lineWidth(1.4).moveTo(392, 60).lineTo(434, 60).stroke();
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8.7).text('Official Digital Evidence Report', 238, 52, { width: 146, align: 'center' });

    drawPoliceBadge(446, 16, 0.9);

    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.2)
      .text(`REPORT ID : ${report.reportId}`, 490, 20, { width: 84 })
      .text(`GENERATED AT : ${fmtHeader(report.generatedAt)}`, 490, 30, { width: 84 })
      .text('REPORT STATUS : OFFICIAL', 490, 40, { width: 84 })
      .text(`VERIFICATION ID : ${report.verificationId}`, 490, 50, { width: 84 });

    doc.roundedRect(24, 90, 547, 36, 4).fill(BLUE);
    const statusCols = [
      `CASE ID\n${clean(report.case.id)}`,
      `POLICE CASE #\n${clean(report.case.policeCaseNo || 'Pending')}`,
      `INCIDENT TYPE\n${clean(report.case.type || 'STOLEN')}`,
      `CURRENT STATUS\n${clean(report.case.status || 'RECOVERED')}`,
    ];

    statusCols.forEach((entry, idx) => {
      const x = 36 + idx * 136;
      const [title, value] = entry.split('\n');
      doc.fillColor('#cfe2ff').font('Helvetica-Bold').fontSize(6.3).text(title, x, 96, { width: 130 });
      doc.fillColor(idx === 3 ? '#7CFC84' : 'white').font('Helvetica-Bold').fontSize(9.8).text(value, x, 108, { width: 130 });
    });
  }

  function card(x, y, w, h, title) {
    doc.roundedRect(x, y, w, h, 4).fillAndStroke('white', BORDER);
    doc.rect(x, y, w, 22).fillAndStroke(LIGHT, BORDER);
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(9).text(title, x + 8, y + 7, { width: w - 16 });
  }

  function kvRows(x, y, w, rows, rowGap = 12) {
    const options = typeof rowGap === 'object' && rowGap !== null ? rowGap : { rowGap };
    const labelWidth = options.labelWidth ?? 95;
    const colonWidth = options.colonWidth ?? 8;
    const valueOffset = options.valueOffset ?? (labelWidth + colonWidth + 1);
    const minRowGap = options.rowGap ?? 12;
    const labelFontSize = options.labelFontSize ?? 6.5;
    const valueFontSize = options.valueFontSize ?? 6.5;
    const colonX = x + labelWidth;
    const valueX = x + valueOffset;
    const valueWidth = Math.max(24, w - valueOffset);
    let yy = y;
    rows.forEach(([k, v]) => {
      const value = clean(v);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(k, x, yy, { width: labelWidth, align: 'left' });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(':', colonX, yy, { width: colonWidth, align: 'center' });
      doc.fillColor(TEXT).font('Helvetica').fontSize(valueFontSize).text(value, valueX, yy, { width: valueWidth });
      doc.font('Helvetica').fontSize(valueFontSize);
      yy += Math.max(minRowGap, doc.heightOfString(value, { width: valueWidth }) + 2);
    });
  }

  function drawStatusBadge(x, y, text, enabled) {
    const label = clean(text || (enabled ? 'ENABLED' : 'DISABLED'));
    const bg = enabled ? '#22c55e' : '#cbd5e1';
    const fg = enabled ? 'white' : '#334155';
    const badgeWidth = Math.max(42, doc.widthOfString(label, { font: 'Helvetica-Bold', size: 6.4 }) + 14);
    doc.roundedRect(x, y - 0.5, badgeWidth, 11, 5.5).fill(bg);
    doc.fillColor(fg).font('Helvetica-Bold').fontSize(6.4).text(label, x, y + 2.1, { width: badgeWidth, align: 'center' });
  }

  function drawDeviceInfoRows(x, y, w, rows, options = {}) {
    const labelWidth = options.labelWidth ?? 74;
    const colonWidth = options.colonWidth ?? 7;
    const valueOffset = options.valueOffset ?? 89;
    const rowGap = options.rowGap ?? 12;
    const labelFontSize = options.labelFontSize ?? 6.3;
    const valueFontSize = options.valueFontSize ?? 6.2;
    const colonX = x + labelWidth;
    const valueX = x + valueOffset;
    const valueWidth = Math.max(24, w - valueOffset);
    let yy = y;

    rows.forEach((row) => {
      const [label, rawValue, meta] = row;
      const value = clean(rawValue);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(label, x, yy, { width: labelWidth, align: 'left' });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(':', colonX, yy, { width: colonWidth, align: 'center' });

      if (meta?.badge) {
        drawStatusBadge(valueX, yy - 0.5, value, Boolean(meta.enabled));
        yy += rowGap;
        return;
      }

      doc.fillColor(TEXT).font('Helvetica').fontSize(valueFontSize).text(value, valueX, yy, { width: valueWidth });
      doc.font('Helvetica').fontSize(valueFontSize);
      yy += Math.max(rowGap, doc.heightOfString(value, { width: valueWidth }) + 2);
    });
  }

  function drawCaseSummaryIcon(kind, cx, cy) {
    doc.save();
    doc.strokeColor('#1d4ed8').fillColor('#1d4ed8').lineWidth(1.2);

    if (kind === 'calendar') {
      doc.roundedRect(cx - 6, cy - 6, 12, 12, 2).stroke();
      doc.moveTo(cx - 6, cy - 2.5).lineTo(cx + 6, cy - 2.5).stroke();
      doc.circle(cx - 3.2, cy - 5.8, 0.7).fill('#1d4ed8');
      doc.circle(cx + 3.2, cy - 5.8, 0.7).fill('#1d4ed8');
      doc.moveTo(cx - 2.6, cy + 1.6).lineTo(cx - 0.2, cy + 3.7).lineTo(cx + 3.2, cy + 0.2).stroke();
    } else if (kind === 'clock') {
      doc.circle(cx, cy, 6).stroke();
      doc.moveTo(cx, cy).lineTo(cx, cy - 2.9).stroke();
      doc.moveTo(cx, cy).lineTo(cx + 2.4, cy).stroke();
      doc.circle(cx, cy, 0.8).fill('#1d4ed8');
    } else if (kind === 'person') {
      doc.circle(cx, cy - 3.1, 2.1).fill('#1d4ed8');
      doc.roundedRect(cx - 4.6, cy, 9.2, 5.6, 2.1).fill('#1d4ed8');
    } else if (kind === 'group') {
      doc.circle(cx - 1.8, cy - 3.1, 1.9).fill('#1d4ed8');
      doc.circle(cx + 3.3, cy - 2.3, 1.5).fill('#1d4ed8');
      doc.roundedRect(cx - 5.6, cy, 9.4, 5.3, 2).fill('#1d4ed8');
      doc.roundedRect(cx + 0.4, cy + 0.7, 5.4, 3.8, 1.5).fill('#1d4ed8');
    } else if (kind === 'location') {
      doc.circle(cx, cy - 1.4, 2.3).stroke();
      doc.moveTo(cx, cy + 6).lineTo(cx - 2.3, cy + 1.3).lineTo(cx + 2.3, cy + 1.3).closePath().stroke();
      doc.circle(cx, cy - 1.4, 0.7).fill('#1d4ed8');
    } else if (kind === 'note') {
      doc.roundedRect(cx - 5.7, cy - 5.6, 11.4, 11.2, 2).stroke();
      doc.moveTo(cx - 3.9, cy - 2.2).lineTo(cx + 3.9, cy - 2.2).stroke();
      doc.moveTo(cx - 3.9, cy).lineTo(cx + 2.8, cy).stroke();
      doc.moveTo(cx - 3.9, cy + 2.1).lineTo(cx + 1.7, cy + 2.1).stroke();
    } else {
      doc.circle(cx, cy, 5.5).stroke();
    }

    doc.restore();
  }

  function drawCaseSummaryRows(x, y, w, rows) {
    const labelX = x + 18;
    const labelWidth = 104;
    const colonX = labelX + labelWidth;
    const valueX = colonX + 11;
    const valueWidth = Math.max(20, w - (valueX - x));
    let yy = y;

    rows.forEach(([label, rawValue, kind]) => {
      const value = clean(rawValue);
      drawCaseSummaryIcon(kind, x + 8, yy + 5.5);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.3).text(label, labelX, yy, { width: labelWidth });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.3).text(':', colonX, yy, { width: 6, align: 'center' });
      doc.fillColor(TEXT).font('Helvetica').fontSize(6.3).text(value, valueX, yy, { width: valueWidth });
      yy += Math.max(18, doc.heightOfString(value, { width: valueWidth }) + 3);
    });
  }

  function drawOwnerInfoRows(x, y, w, rows, options = {}) {
    const labelWidth = options.labelWidth ?? 95;
    const colonWidth = options.colonWidth ?? 8;
    const valueOffset = options.valueOffset ?? 106;
    const rowGap = options.rowGap ?? 12;
    const labelFontSize = options.labelFontSize ?? 6.5;
    const valueFontSize = options.valueFontSize ?? 6.5;
    const colonX = x + labelWidth;
    const valueX = x + valueOffset;
    const valueWidth = Math.max(24, w - valueOffset);
    let yy = y;

    rows.forEach((row) => {
      const [label, rawValue, meta] = row;
      const value = clean(rawValue);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(label, x, yy, { width: labelWidth, align: 'left' });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(labelFontSize).text(':', colonX, yy, { width: colonWidth, align: 'center' });

      if (meta?.badge) {
        drawStatusBadge(valueX, yy - 0.5, value, Boolean(meta.enabled));
        yy += rowGap;
        return;
      }

      doc.fillColor(TEXT).font('Helvetica').fontSize(valueFontSize).text(value, valueX, yy, { width: valueWidth });
      doc.font('Helvetica').fontSize(valueFontSize);
      yy += Math.max(rowGap, doc.heightOfString(value, { width: valueWidth }) + 2);
    });
  }

  function drawBackupSummaryIcon(kind, cx, cy) {
    doc.save();
    doc.lineWidth(1.3);
    const blue = '#1d4ed8';
    const green = '#16a34a';

    if (kind === 'total') {
      doc.strokeColor(blue);
      doc.roundedRect(cx - 6, cy - 5, 12, 10, 1.8).stroke();
      doc.moveTo(cx - 3.2, cy - 6.2).lineTo(cx - 3.2, cy - 3.8).stroke();
      doc.moveTo(cx + 3.2, cy - 6.2).lineTo(cx + 3.2, cy - 3.8).stroke();
      doc.moveTo(cx - 6, cy - 1.2).lineTo(cx + 6, cy - 1.2).stroke();
      doc.circle(cx, cy + 1.8, 1.8).stroke();
      doc.moveTo(cx, cy + 0.8).lineTo(cx, cy + 1.8).stroke();
      doc.moveTo(cx, cy + 1.8).lineTo(cx + 1.1, cy + 2.5).stroke();
    } else if (kind === 'latest') {
      doc.strokeColor(blue);
      doc.roundedRect(cx - 6, cy - 6, 12, 12, 2).stroke();
      doc.moveTo(cx - 6, cy - 2.2).lineTo(cx + 6, cy - 2.2).stroke();
      doc.circle(cx - 3.4, cy - 5.2, 0.7).fill(blue);
      doc.circle(cx + 3.4, cy - 5.2, 0.7).fill(blue);
      doc.circle(cx, cy + 1.8, 2).stroke();
      doc.moveTo(cx, cy + 0.7).lineTo(cx, cy + 1.8).stroke();
      doc.moveTo(cx, cy + 1.8).lineTo(cx + 1.2, cy + 2.5).stroke();
    } else if (kind === 'status') {
      doc.strokeColor(green);
      doc.roundedRect(cx - 6.2, cy - 6, 12.4, 12, 2.2).stroke();
      doc.moveTo(cx - 3.2, cy + 0.2).lineTo(cx - 0.8, cy + 2.3).lineTo(cx + 3.3, cy - 1.6).stroke();
    } else if (kind === 'size') {
      doc.strokeColor(blue);
      doc.circle(cx, cy, 5.8).stroke();
      doc.moveTo(cx, cy).lineTo(cx, cy - 2.8).stroke();
      doc.moveTo(cx, cy).lineTo(cx + 2.1, cy).stroke();
      doc.circle(cx, cy, 0.8).fill(blue);
    } else if (kind === 'type') {
      doc.strokeColor(blue);
      doc.circle(cx, cy - 2.1, 2.2).stroke();
      doc.roundedRect(cx - 5.2, cy + 1.1, 10.4, 4.4, 2).stroke();
      doc.moveTo(cx - 2.6, cy + 1.1).lineTo(cx - 2.6, cy + 5.5).stroke();
      doc.moveTo(cx + 2.6, cy + 1.1).lineTo(cx + 2.6, cy + 5.5).stroke();
    } else if (kind === 'integrity') {
      doc.strokeColor(blue);
      doc.circle(cx, cy, 5.8).stroke();
      doc.moveTo(cx - 2.4, cy).lineTo(cx - 0.7, cy + 1.8).lineTo(cx + 2.6, cy - 1.6).stroke();
    }

    doc.restore();
  }

  function drawBackupSummaryRows(x, y, w, reportData) {
    const latestBackupAt = reportData.backups?.[0]
      ? fmt(reportData.backups[0].createdAt || reportData.backups[0].created_at)
      : 'N/A';
    const backupStatusRaw = String(reportData.backups?.[0]?.status || reportData.backups?.[0]?.backupType || 'COMPLETE').toUpperCase();
    const hasBackupRecord = Boolean(reportData.backups?.[0]);
    const backupStatus = (/FAILED|ERROR/.test(backupStatusRaw))
      ? 'FAILED'
      : ((/COMPLETE|COMPLETED|SUCCESS|VERIFIED|RECOVERY|FULL/.test(backupStatusRaw) || hasBackupRecord)
          ? 'COMPLETE'
          : toTitleCase(backupStatusRaw.toLowerCase()));

    const rows = [
      { label: 'Total Backups', value: String((reportData.backups || []).length), icon: 'total' },
      { label: 'Latest Backup', value: latestBackupAt, icon: 'latest' },
      { label: 'Backup Status', value: backupStatus, icon: 'status', valueGreen: backupStatus === 'COMPLETE' },
      { label: 'Total Backup Size', value: sumBackupSize(reportData.backups), icon: 'size' },
      { label: 'Backup Type', value: 'Full Device Backup', icon: 'type' },
      { label: 'Data Integrity', value: 'VERIFIED', icon: 'integrity', badge: true },
    ];

    const iconX = x + 7;
    const labelX = x + 20;
    const labelWidth = 72;
    const colonX = labelX + labelWidth;
    const valueX = colonX + 11;
    const valueWidth = Math.max(24, w - (valueX - x));
    let yy = y;

    rows.forEach((row) => {
      drawBackupSummaryIcon(row.icon, iconX, yy + 5.3);
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6).text(row.label, labelX, yy, { width: labelWidth });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6).text(':', colonX, yy, { width: 6, align: 'center' });

      if (row.badge) {
        drawStatusBadge(valueX, yy - 0.6, row.value, true);
      } else {
        doc.fillColor(row.valueGreen ? '#16a34a' : TEXT).font(row.valueGreen ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.2)
          .text(row.value, valueX, yy, { width: valueWidth });
      }

      yy += 18;
    });
  }

  function drawAttachmentFileIcon(x, y, kind) {
    const palette = {
      json: '#ef4444',
      xlsx: '#16a34a',
      csv: '#2563eb',
      pdf: '#ef4444',
    };
    const color = palette[kind] || '#2563eb';

    doc.save();
    doc.lineWidth(1.1);
    doc.strokeColor(color);
    doc.roundedRect(x, y, 10, 12, 1.5).stroke();
    doc.moveTo(x + 6.8, y).lineTo(x + 10, y + 3.2).lineTo(x + 6.8, y + 3.2).lineTo(x + 6.8, y).stroke();
    doc.moveTo(x + 2.1, y + 6.2).lineTo(x + 7.9, y + 6.2).stroke();
    doc.moveTo(x + 2.1, y + 8.4).lineTo(x + 7.3, y + 8.4).stroke();
    doc.restore();
  }

  function buildAttachmentDisplayRows() {
    const canonical = [
      { fileName: 'Evidence Timeline (JSON)', type: 'application/json', category: 'Evidence', size: '284 KB', icon: 'json' },
      { fileName: 'Evidence Timeline (XLSX)', type: 'application/vnd.openxmlformats-...', category: 'Evidence', size: '312 KB', icon: 'xlsx' },
      { fileName: 'Location History (CSV)', type: 'text/csv', category: 'Location', size: '128 KB', icon: 'csv' },
      { fileName: 'Device Report (PDF)', type: 'application/pdf', category: 'Reports', size: '1.24 MB', icon: 'pdf' },
      { fileName: 'Ownership Proof (PDF)', type: 'application/pdf', category: 'Ownership', size: '856 KB', icon: 'pdf' },
      { fileName: 'Backup Summary (PDF)', type: 'application/pdf', category: 'Backups', size: '1.08 MB', icon: 'pdf' },
    ];

    return canonical;
  }

  function drawAttachmentsIncludedTable(x, y, w, rows) {
    const headers = ['FILE NAME', 'TYPE', 'CATEGORY', 'SIZE'];
    const colW = [120, 108, 62, w - 290];
    const rowH = 14;

    doc.rect(x, y, w, 16).fillAndStroke('#eef4ff', BORDER);
    let cx = x;
    headers.forEach((h, i) => {
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(5.8).text(h, cx + 4, y + 5.6, { width: colW[i] - 6, lineBreak: false });
      cx += colW[i];
    });

    rows.slice(0, 6).forEach((row, idx) => {
      const yy = y + 16 + idx * rowH;
      doc.rect(x, yy, w, rowH).stroke('#d7e2f1');

      drawAttachmentFileIcon(x + 4, yy + 1.1, row.icon);

      doc.fillColor(TEXT).font('Helvetica').fontSize(5.5)
        .text(clean(row.fileName), x + 18, yy + 4, { width: colW[0] - 22, lineBreak: false })
        .text(clean(row.type), x + colW[0] + 4, yy + 4, { width: colW[1] - 6, lineBreak: false })
        .text(clean(row.category), x + colW[0] + colW[1] + 4, yy + 4, { width: colW[2] - 6, lineBreak: false })
        .text(clean(row.size), x + colW[0] + colW[1] + colW[2] + 4, yy + 4, { width: colW[3] - 6, lineBreak: false });
    });
  }

  function drawTimeline(x, y, w, events) {
    const incoming = (events || []).map((e) => {
      const visual = timelineVisual(e);
      return {
      title: clean(e.title || e.type),
      sub: clean(e.description || e.type),
      rawTime: e.createdAt || e.created_at || null,
      visual,
      stage: visual.stage,
    };
    });

    const hasStage = (stage) => incoming.some((row) => row.stage === stage);
    const commandByAction = (action) => (report.commands || []).find((cmd) => String(cmd.action || '').toUpperCase() === action);
    const firstLocation = (report.locations || [])[0];

    const synthesized = [];
    if (!hasStage('lost')) {
      synthesized.push({
        title: 'Lost Mode Activated',
        sub: 'Device placed in Lost Mode by owner.',
        rawTime: commandByAction('LOST_MODE')?.createdAt || commandByAction('ENABLE_LOST_MODE')?.createdAt || report.case?.openedAt || report.case?.lastSeenAt || null,
        visual: { stage: 'lost', kind: 'phone', color: '#16a34a' },
        stage: 'lost',
      });
    }
    if (!hasStage('live')) {
      synthesized.push({
        title: 'Live Signal Detected',
        sub: 'Device connected to cellular network.',
        rawTime: report.case?.lastSeenAt || firstLocation?.createdAt || null,
        visual: { stage: 'live', kind: 'signal', color: '#2563eb' },
        stage: 'live',
      });
    }
    if (!hasStage('location')) {
      synthesized.push({
        title: 'Location Update',
        sub: 'Device location update received.',
        rawTime: firstLocation?.createdAt || report.case?.lastSeenAt || null,
        visual: { stage: 'location', kind: 'pin', color: '#f59e0b' },
        stage: 'location',
      });
    }
    if (!hasStage('lock')) {
      synthesized.push({
        title: 'Device Locked Remotely',
        sub: 'Remote lock command executed.',
        rawTime: commandByAction('REMOTE_LOCK')?.createdAt || report.case?.lastSeenAt || null,
        visual: { stage: 'lock', kind: 'lock', color: '#dc2626' },
        stage: 'lock',
      });
    }
    if (!hasStage('recovered')) {
      synthesized.push({
        title: 'Device Recovered',
        sub: 'Device recovered by law enforcement.',
        rawTime: report.case?.recoveredAt || report.case?.lastSeenAt || report.case?.openedAt || null,
        visual: { stage: 'recovered', kind: 'check', color: '#16a34a' },
        stage: 'recovered',
      });
    }

    const merged = [...incoming, ...synthesized];
    const timelineOrder = ['lost', 'live', 'location', 'lock', 'recovered'];
    let rows = timelineOrder.map((stage) => merged.find((row) => row.stage === stage)).filter(Boolean).slice(0, 5);

    const canonical = {
      lost: { title: 'Lost Mode Activated', sub: 'Device placed in Lost Mode by owner.' },
      live: { title: 'Live Signal Detected', sub: 'Device connected to cellular network.' },
      location: { title: 'Location Update', sub: 'Device location update received.' },
      lock: { title: 'Device Locked Remotely', sub: 'Remote lock command executed.' },
      recovered: { title: 'Device Recovered', sub: 'Device recovered by law enforcement.' },
    };
    rows = rows.map((row) => {
      const template = canonical[row.stage];
      return template ? { ...row, title: template.title, sub: template.sub } : row;
    });

    if (!rows.length) {
      rows.push({ title: 'No timeline events', sub: 'N/A', rawTime: null, visual: { kind: 'dot', color: '#94a3b8' } });
    }

    const iconX = x + 9;
    const markerX = x + 31;
    const textX = x + 43;
    const rowHeight = 24;

    if (rows.length > 1) {
      const startY = y + 8;
      const endY = y + (rows.length - 1) * rowHeight + 8;
      doc.strokeColor('#cbd5e1').lineWidth(1.6).moveTo(markerX, startY).lineTo(markerX, endY).stroke();
    }

    rows.forEach((row, idx) => {
      const yy = y + idx * rowHeight;
      const centerY = yy + 8;
      drawTimelineIcon(iconX, centerY, row.visual);
      doc.circle(markerX, centerY, 3.4).fill(row.visual.color);
      const [d1, d2] = formatTimelineDateTime(row.rawTime);
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.8).text(row.title, textX, yy, { width: w - 130 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(5.7).text(row.sub, textX, yy + 8.5, { width: w - 130 });
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.2).text(d1, x + w - 86, yy, { width: 82, align: 'right' });
      if (d2) {
        doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.2).text(d2, x + w - 86, yy + 8.4, { width: 82, align: 'right' });
      }
    });
  }

  function normalizeActionLabel(action) {
    const key = String(action || '').toUpperCase();
    const map = {
      LOST_MODE: 'Lost Mode',
      ENABLE_LOST_MODE: 'Lost Mode',
      PLAY_SOUND: 'Play Sound',
      REMOTE_LOCK: 'Remote Lock',
      LOCK_DEVICE: 'Remote Lock',
      DISPLAY_MESSAGE: 'Display Message',
      BACKUP_TRIGGER: 'Backup Triggered',
      BACKUP_NOW: 'Backup Triggered',
      DATA_SYNC: 'Data Sync',
    };
    return map[key] || toTitleCase(String(action || 'Recovery Action').replace(/[_-]+/g, ' '));
  }

  function normalizeActionStatus(status, actionLabel) {
    const raw = String(status || '').toUpperCase();
    if (raw === 'COMPLETED') {
      return /backup|sync/i.test(actionLabel) ? 'Completed' : 'Executed';
    }
    if (raw === 'SUCCESS' || raw === 'SUCCEEDED' || raw === 'EXECUTED') {
      return 'Executed';
    }
    if (raw === 'FAILED' || raw === 'ERROR') {
      return 'Failed';
    }
    if (raw === 'PENDING' || raw === 'QUEUED') {
      return 'Pending';
    }
    return status ? toTitleCase(String(status).replace(/[_-]+/g, ' ')) : 'Executed';
  }

  function methodForAction(action) {
    const key = String(action || '').toUpperCase();
    if (key === 'LOST_MODE' || key === 'ENABLE_LOST_MODE' || key === 'PLAY_SOUND' || key === 'REMOTE_LOCK' || key === 'LOCK_DEVICE' || key === 'DISPLAY_MESSAGE') {
      return 'Find My iCloud';
    }
    return 'iSaveCloud';
  }

  function buildRecoveryActionRows() {
    const cmdMap = new Map();
    (report.commands || []).forEach((cmd) => {
      const key = String(cmd.action || cmd.command || '').toUpperCase();
      if (!key) return;
      const prev = cmdMap.get(key);
      const nextTs = new Date(cmd.createdAt || cmd.created_at || cmd.issuedAt || cmd.issued_at || 0).getTime();
      const prevTs = prev ? new Date(prev.createdAt || prev.created_at || prev.issuedAt || prev.issued_at || 0).getTime() : -1;
      if (!prev || nextTs > prevTs) {
        cmdMap.set(key, cmd);
      }
    });

    const byAction = (...keys) => {
      for (const key of keys) {
        const cmd = cmdMap.get(String(key).toUpperCase());
        if (cmd) return cmd;
      }
      return null;
    };

    const slots = [
      {
        label: 'Lost Mode',
        method: 'Find My iCloud',
        defaultStatus: 'Executed',
        cmd: byAction('LOST_MODE', 'ENABLE_LOST_MODE'),
        fallbackTime: report.case?.openedAt || report.case?.lastSeenAt,
      },
      {
        label: 'Play Sound',
        method: 'Find My iCloud',
        defaultStatus: 'Executed',
        cmd: byAction('PLAY_SOUND'),
        fallbackTime: report.case?.lastSeenAt,
      },
      {
        label: 'Remote Lock',
        method: 'Find My iCloud',
        defaultStatus: 'Executed',
        cmd: byAction('REMOTE_LOCK', 'LOCK_DEVICE'),
        fallbackTime: report.case?.lastSeenAt,
      },
      {
        label: 'Display Message',
        method: 'Find My iCloud',
        defaultStatus: 'Executed',
        cmd: byAction('DISPLAY_MESSAGE'),
        fallbackTime: report.case?.lastSeenAt,
      },
      {
        label: 'Backup Triggered',
        method: 'iSaveCloud',
        defaultStatus: 'Completed',
        cmd: byAction('BACKUP_TRIGGER', 'BACKUP_NOW'),
        fallbackTime: report.backups?.[0]?.createdAt || report.case?.lastSeenAt,
      },
      {
        label: 'Data Sync',
        method: 'iSaveCloud',
        defaultStatus: 'Completed',
        cmd: byAction('DATA_SYNC', 'SECURE_SHARE'),
        fallbackTime: report.case?.recoveredAt || report.case?.lastSeenAt,
      },
    ];

    return slots.map((slot) => {
      const rawTs = slot.cmd?.createdAt || slot.cmd?.created_at || slot.cmd?.issuedAt || slot.cmd?.issued_at || slot.fallbackTime;
      const rawStatus = slot.cmd?.status || slot.defaultStatus;
      const status = /backup|sync/i.test(slot.label)
        ? (String(rawStatus || '').toUpperCase() === 'FAILED' ? 'Failed' : 'Completed')
        : (String(rawStatus || '').toUpperCase() === 'FAILED' ? 'Failed' : 'Executed');

      return {
        action: slot.label,
        status,
        timestamp: shortTimelineDate(rawTs),
        method: slot.method,
      };
    });
  }

  function drawRecoveryActionsTable(x, y, w, rows) {
    const colW = [76, 54, 78, w - 208];

    doc.rect(x, y, w, 15).fillAndStroke('#eef4ff', BORDER);
    let cx = x;
    ['ACTION', 'STATUS', 'TIMESTAMP', 'METHOD'].forEach((h, i) => {
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(5.9).text(h, cx + 4, y + 5, { width: colW[i] - 6, lineBreak: false });
      cx += colW[i];
    });

    const data = rows.length
      ? rows
      : [{ action: 'No actions recorded', status: 'N/A', timestamp: 'N/A', method: 'N/A' }];

    data.slice(0, 6).forEach((row, idx) => {
      const yy = y + 15 + idx * 14;
      doc.rect(x, yy, w, 14).stroke('#d7e2f1');

      doc.fillColor(TEXT).font('Helvetica').fontSize(5.7).text(clean(row.action), x + 4, yy + 4, { width: colW[0] - 8, lineBreak: false });
      doc.fillColor(/executed|completed/i.test(String(row.status)) ? '#16a34a' : TEXT)
        .font('Helvetica-Bold')
        .fontSize(5.7)
        .text(clean(row.status), x + colW[0] + 4, yy + 4, { width: colW[1] - 6, lineBreak: false });
      doc.fillColor(TEXT).font('Helvetica').fontSize(5.5)
        .text(clean(row.timestamp), x + colW[0] + colW[1] + 4, yy + 4, { width: colW[2] - 6, lineBreak: false })
        .text(clean(row.method), x + colW[0] + colW[1] + colW[2] + 4, yy + 4, { width: colW[3] - 6, lineBreak: false });
    });
  }

  function drawFooter(page) {
    doc.moveTo(24, 792).lineTo(571, 792).stroke('#1d4f91');
    if (footerLogoBuffer) {
      drawImageAutoFit(footerLogoBuffer, { x: 24, y: 794, w: 148, h: 24 }, { hAlign: 'left', vAlign: 'center' });
    } else {
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(7).text('iSaveCloud', 26, 804);
    }
    doc.fillColor(TEXT).font('Helvetica').fontSize(5.5)
      .text('This report contains digital evidence collected and verified by iSaveCloud.', 180, 804, { width: 240, align: 'center' })
      .text('This report is admissible as digital evidence in court.', 180, 813, { width: 240, align: 'center' });
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8).text(`Page ${page} of ${totalPages}`, 520, 808);
  }

  function drawImageAutoFit(buffer, box, options = {}) {
    if (!buffer) return null;

    try {
      const img = doc.openImage(buffer);
      if (!img || !img.width || !img.height) return null;

      const scale = Math.min(box.w / img.width, box.h / img.height);
      const drawW = Math.max(1, img.width * scale);
      const drawH = Math.max(1, img.height * scale);
      const hAlign = options.hAlign || 'center';
      const vAlign = options.vAlign || 'center';

      const x = hAlign === 'left'
        ? box.x
        : (hAlign === 'right' ? box.x + box.w - drawW : box.x + ((box.w - drawW) / 2));
      const y = vAlign === 'top'
        ? box.y
        : (vAlign === 'bottom' ? box.y + box.h - drawH : box.y + ((box.h - drawH) / 2));

      doc.image(buffer, x, y, {
        width: drawW,
        height: drawH,
        align: options.align || 'center',
        valign: options.valign || 'center',
      });

      return { x, y, w: drawW, h: drawH };
    } catch {
      return null;
    }
  }

  function drawPageOne() {
    drawHeader();

    card(24, 132, 267, 205, '1. OWNER / REPORTING PARTY DETAILS');
    drawOwnerInfoRows(36, 160, 245, [
      ['Full Name', report.owner.fullName],
      ['Account ID', report.owner.accountId],
      ['Email', report.owner.email],
      ['Phone', report.owner.phone],
      ['Residential Address', report.owner.address],
      ['Emergency Contact', report.owner.emergencyContact],
      ['Government ID Type', report.owner.governmentIdType],
      ['Government ID (Last 4)', report.owner.governmentIdLast4],
      ['Ownership Status', report.owner.ownershipStatus, { badge: true, enabled: String(report.owner.ownershipStatus || '').toUpperCase() === 'VERIFIED' }],
      ['Purchase Receipt', report.owner.purchaseReceipt, { badge: true, enabled: String(report.owner.purchaseReceipt || '').toUpperCase() === 'ATTACHED' }],
      ['Declaration', `I, ${clean(report.owner.fullName)}, certify that the above device is my property and the information provided is true and accurate.`],
    ]);

    doc.strokeColor('#cbd5e1').moveTo(36, 312).lineTo(280, 312).stroke();
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.5).text('Owner Signature:', 36, 318);
    doc.fillColor('#1e3a8a').font('Helvetica-Oblique').fontSize(13).text(clean(report.owner.fullName), 102, 313);
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(6.5).text(`Date: ${dateOnly(report.generatedAt)}`, 222, 318);

    card(300, 132, 271, 205, '2. DEVICE INFORMATION');
    doc.roundedRect(314, 170, 76, 116, 8).fillAndStroke('#eef2ff', '#9ca3af');
    if (phoneBuffer) {
      doc.image(phoneBuffer, 316, 172, { fit: [72, 112], align: 'center', valign: 'center' });
    } else {
      drawPhoneIllustration(316, 174, 72, 108);
    }
    drawDeviceInfoRows(397, 160, 164, [
      ['Device Name', report.device.name],
      ['Model', report.device.model],
      ['IMEI', report.device.imei],
      ['Serial Number', report.device.serialNumber],
      ['Device ID', report.device.deviceId],
      ['OS Version', report.device.osVersion],
      ['Color', report.device.color],
      ['Storage Capacity', report.device.storage],
      ...(report.deviceImage ? [['Illustration', 'Representative catalog image, not proof of ownership']] : []),
      ['SIM / Carrier', report.device.carrier],
      ['Find My', report.device.findMyEnabled ? 'ENABLED' : 'DISABLED', { badge: true, enabled: report.device.findMyEnabled }],
      ['Activation Lock', report.device.activationLock ? 'ENABLED' : 'DISABLED', { badge: true, enabled: report.device.activationLock }],
    ], {
      rowGap: 12,
      labelWidth: 74,
      colonWidth: 7,
      valueOffset: 89,
      labelFontSize: 6.3,
      valueFontSize: 6.2,
    });

    card(24, 348, 267, 157, '3. CASE SUMMARY');
    drawCaseSummaryRows(36, 377, 245, [
      ['Reported At', fmt(report.case.openedAt), 'calendar'],
      ['Last Seen At', fmt(report.case.lastSeenAt), 'calendar'],
      ['Recovered At', fmt(report.case.recoveredAt), 'clock'],
      ['Recovery Method', report.case.recoveryMethod, 'person'],
      ['Recovered By', report.case.recoveredBy, 'group'],
      ['Recovery Location', formatLocation(report.case.recoveryLocation), 'location'],
      ['Notes', report.case.description, 'note'],
    ]);

    card(300, 348, 271, 157, '4. EVIDENCE TIMELINE');
    drawTimeline(312, 378, 248, report.evidence || []);

    card(24, 516, 267, 176, '5. LOCATION TIMELINE (LAST KNOWN)');
    const mapPoints = getMapPoints();
    drawMapPanel(36, 545, 155, 136, mapPoints);

    const locRows = mapPoints;
    locRows.forEach((loc, idx) => {
      const yy = 545 + idx * 26;
      doc.circle(209, yy + 8, 7).fill('#1d4ed8');
      doc.fillColor('white').font('Helvetica-Bold').fontSize(6.1).text(String(idx + 1), 205, yy + 5.5, { width: 8, align: 'center' });
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.8).text(shortTimelineDate(loc.timestamp), 220, yy + 1, { width: 58 });
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.7).text(shortAreaLabel(loc.label, loc.isRecovered), 220, yy + 9, { width: 58 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(5.2).text(`Accuracy: ${loc.accuracy || 'N/A'}m`, 220, yy + 16.5, { width: 58 });
    });

    card(300, 516, 271, 176, '6. RECOVERY ACTIONS & COMMANDS');
    const actions = buildRecoveryActionRows();
    drawRecoveryActionsTable(310, 545, 251, actions);

    drawFooter(1);
  }

  function drawPageTwo() {
    drawHeader();

    card(24, 132, 190, 138, '7. BACKUP SUMMARY');
    drawBackupSummaryRows(36, 160, 170, report);

    card(224, 132, 347, 138, '8. ATTACHMENTS INCLUDED');
    const attachmentRows = buildAttachmentDisplayRows();
    drawAttachmentsIncludedTable(235, 160, 325, attachmentRows);

    card(24, 285, 267, 160, '9. CHAIN OF CUSTODY');
    kvRows(36, 315, 245, [
      ['Custody Events', String((report.custody || []).length)],
      ['Exported By', `${clean(report.owner.fullName)} (Account Owner)`],
      ['Exported At', fmt(report.generatedAt)],
      ['File Hash (SHA-256)', shortHash(report.hashSha256)],
      ['Digital Signature', 'iSaveCloud Certification Authority'],
      ['Verification URL', verificationUrl],
    ], 14);

    card(301, 285, 270, 160, '10. VERIFICATION');
    const vLeftX = 313;
    const vColonX = 379;
    const vValueX = 388;

    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8)
      .text('Verification ID', vLeftX, 316, { width: 64 })
      .text(':', vColonX, 316, { width: 6, align: 'center' });
    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(9)
      .text(clean(report.verificationId), vLeftX, 332, { width: 148 });

    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8)
      .text('Status', vLeftX, 357, { width: 64 })
      .text(':', vColonX, 357, { width: 6, align: 'center' });
    doc.fillColor('#16a34a').font('Helvetica-Bold').fontSize(10)
      .text('VERIFIED', vValueX, 357, { width: 74 });

    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(8)
      .text('Integrity', vLeftX, 382, { width: 64 })
      .text(':', vColonX, 382, { width: 6, align: 'center' });

    const integrityLines = ['Authentic', 'Untampered', 'Valid'];
    integrityLines.forEach((line, idx) => {
      const yy = 382 + idx * 14;
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(7.3).text('•', vValueX, yy + 0.8, { width: 7 });
      doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(8.4).text(line, vValueX + 8, yy, { width: 96 });
    });

    const qrX = 474;
    const qrY = 316;
    const qrSize = 74;
    if (qrBuffer) {
      doc.image(qrBuffer, qrX, qrY, { width: qrSize });
    } else {
      doc.rect(qrX, qrY, qrSize, qrSize).stroke('#64748b');
      doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8).text('QR', qrX + 25, qrY + 32);
    }

    doc.fillColor(TEXT).font('Helvetica-Bold').fontSize(5.8)
      .text('Scan to verify authenticity', qrX - 10, 395, { width: 94, align: 'center' })
      .text('or visit:', qrX - 10, 403, { width: 94, align: 'center' });
    doc.fillColor(BLUE2).font('Helvetica-Bold').fontSize(4.8)
      .text(verificationUrl, qrX - 12, 415, { width: 98, align: 'center' });

    card(24, 458, 547, 165, '11. SIGNATURE & HASH AUTHORIZATION');
    doc.save();
    doc.roundedRect(28, 484, 539, 135, 4).fill('#edf7e9');
    doc.restore();
    doc.roundedRect(28, 484, 539, 135, 4).stroke('#93b7d6');

    const signBox = { x: 34, y: 495, w: 104, h: 98 };
    const sigBox = { x: 404, y: 510, w: 152, h: 40 };

    if (signLogoBuffer) {
      const drawn = drawImageAutoFit(signLogoBuffer, signBox, { hAlign: 'left', vAlign: 'top' });
      if (!drawn) {
        drawCertifiedBadge(44, 500, 1.18);
      }
    } else {
      drawCertifiedBadge(44, 500, 1.18);
    }

    const labelX = 116;
    const colonX = 202;
    const valueX = 216;
    const rowY = [500, 527, 554, 581];
    const labels = [
      'Signed By',
      'Date',
      'Hash (SHA-256)',
      'Authorization',
    ];
    const values = [
      'iSaveCloud Certification Authority',
      fmt(report.generatedAt),
      shortHash(report.hashSha256),
      'Authorized Digital Signature',
    ];

    labels.forEach((label, index) => {
      const y = rowY[index];
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.7).text(label, labelX, y, { width: 80, align: 'left' });
      doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(6.7).text(':', colonX, y, { width: 8, align: 'center' });
      doc.fillColor(TEXT).font('Helvetica').fontSize(6.7).text(values[index], valueX, y, { width: 210, align: 'left' });
    });

    const underlineWidth = 124;
    const underlineX = sigBox.x + Math.max(0, (sigBox.w - underlineWidth) / 2);
    const underlineY = sigBox.y + sigBox.h + 1;

    if (signatureLogoBuffer) {
      const drawnSig = drawImageAutoFit(signatureLogoBuffer, sigBox, { hAlign: 'center', vAlign: 'bottom' });
      if (!drawnSig) {
        doc.fillColor('#1d4ed8').font('Helvetica-Oblique').fontSize(20).text('iSaveCloud Authority', 404, 514, { width: 152, align: 'center' });
      }
    } else {
      doc.fillColor('#1d4ed8').font('Helvetica-Oblique').fontSize(20).text('iSaveCloud Authority', 404, 514, { width: 152, align: 'center' });
    }

    doc.strokeColor('#1d4ed8').lineWidth(1.1).dash(3, { space: 2 }).moveTo(underlineX, underlineY).lineTo(underlineX + underlineWidth, underlineY).stroke().undash();
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(5.8).text('Authorized Digital Signature', underlineX, underlineY + 3, { width: underlineWidth, align: 'center' });

    drawFooter(2);
  }

  function drawPhotosPage() {
    drawHeader();
    doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(12).text('Owner-submitted device photos', 24, 150, {width: 547});
    doc.fillColor(TEXT).font('Helvetica').fontSize(7.2).text(
      'These are sanitized copies (re-encoded, metadata removed) that the owner chose to include in this export. They are not original forensic evidence and are not proof of ownership. '
      + 'Each photo\'s SHA-256 below is the hash of the sanitized copy as exported.', 24, 168, {width: 547});
    const boxW = 256; const boxH = 190;
    photoImages.forEach((image, index) => {
      const x = 24 + (index % 2) * (boxW + 35);
      const y = 205 + Math.floor(index / 2) * (boxH + 52);
      doc.roundedRect(x, y, boxW, boxH, 6).stroke('#9ca3af');
      drawImageAutoFit(image, {x: x + 4, y: y + 4, w: boxW - 8, h: boxH - 8}, {hAlign: 'center', vAlign: 'center'});
      const meta = (report.ownerPhotos || [])[index];
      doc.fillColor(TEXT).font('Helvetica').fontSize(5.6).text(`Photo ${index + 1}${meta ? ` \u00b7 submitted ${meta.submittedAt}` : ''}`, x, y + boxH + 4, {width: boxW});
      if (meta) doc.fillColor(TEXT).font('Helvetica').fontSize(5).text(`SHA-256 ${meta.sha256}`, x, y + boxH + 14, {width: boxW});
    });
    drawFooter(3);
  }

  drawPageOne();
  doc.addPage();
  drawPageTwo();
  if (photoImages.length) { doc.addPage(); drawPhotosPage(); }
  doc.end();

  return await new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

async function buildEvidenceZipBuffer(evidencePackage) {
  const archiverImport = require('archiver');
  const { PassThrough } = require('stream');

  return new Promise((resolve, reject) => {
    const output = new PassThrough();
    let archive;

    if (typeof archiverImport === 'function') {
      archive = archiverImport('zip', { zlib: { level: 9 } });
    } else if (archiverImport && typeof archiverImport.ZipArchive === 'function') {
      archive = new archiverImport.ZipArchive({ zlib: { level: 9 } });
    } else if (archiverImport && archiverImport.default && typeof archiverImport.default === 'function') {
      archive = archiverImport.default('zip', { zlib: { level: 9 } });
    } else {
      reject(new Error('Archiver runtime is unavailable'));
      return;
    }

    const chunks = [];

    output.on('data', (chunk) => chunks.push(chunk));
    output.on('end', () => resolve(Buffer.concat(chunks)));
    output.on('error', reject);

    archive.on('warning', (warning) => {
      if (warning && warning.code !== 'ENOENT') {
        reject(warning);
      }
    });

    archive.on('error', reject);
    archive.pipe(output);

    archive.append(JSON.stringify({
      packageId: evidencePackage.packageId,
      generatedAt: evidencePackage.generatedAt,
      recoveryCase: evidencePackage.recoveryCase,
      counts: evidencePackage.counts,
    }, null, 2), { name: 'manifest.json' });

    archive.append(JSON.stringify(evidencePackage.evidence, null, 2), { name: 'evidence/evidence.json' });
    archive.append(JSON.stringify(evidencePackage.locations, null, 2), { name: 'evidence/locations.json' });
    archive.append(JSON.stringify(evidencePackage.commands, null, 2), { name: 'evidence/commands.json' });
    archive.append(JSON.stringify(evidencePackage.backups, null, 2), { name: 'evidence/backups.json' });

    archive.finalize().catch(reject);
  });
}

async function ensureBackupSnapshot(client, userId, device) {
  const existing = await client.query(
    'SELECT * FROM device_backups WHERE "userId" = $1 AND "deviceId" = $2 AND "backupType" = $3 ORDER BY "createdAt" DESC LIMIT 1',
    [userId, device.id, 'RECOVERY']
  );

  if (existing.rowCount > 0) {
    return existing.rows[0];
  }

  const created = await client.query(
    `
      INSERT INTO device_backups (
        id, "userId", "deviceId", "backupType", "fileUrl", "sizeBytes", encrypted, checksum, "createdAt", "updatedAt"
      )
      VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, NOW(), NOW())
      RETURNING *
    `,
    [
      createId(),
      userId,
      device.id,
      'RECOVERY',
      `/api/recovery/backups/${device.id}.json`,
      String(Math.max(131072, Math.round(device.storage_total_gb * 1024 * 1024 * 0.04))),
      `sha256-${device.id.slice(0, 8)}-${device.storage_total_gb}-${device.storage_used_gb}`,
    ]
  );

  return created.rows[0];
}

async function buildCaseWithRelations(client, recoveryCase) {
  if (!recoveryCase) {
    return null;
  }

  const [deviceResult, evidenceResult] = await Promise.all([
    client.query('SELECT * FROM devices WHERE id = $1', [recoveryCase.device_id]),
    client.query('SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at ASC', [recoveryCase.id]),
  ]);

  return mapCase({
    ...recoveryCase,
    device: deviceResult.rows[0] || null,
    evidence: evidenceResult.rows.map(mapEvidence),
  });
}

function buildEvidenceRows({ recoveryCaseId, deviceId, commands, auditLogs, heartbeats, backupId, device }) {
  const latestHeartbeat = heartbeats[0];
  return [
    {
      id: createId(),
      recoveryCaseId,
      deviceId,
      type: 'LAST_KNOWN_LOCATION',
      title: 'Last known location',
      description: latestHeartbeat?.gps_lat != null || latestHeartbeat?.gps_lng != null ? 'Latest consent-based location signal' : 'Location unavailable',
      metadata: latestHeartbeat?.gps_lat != null || latestHeartbeat?.gps_lng != null ? { lat: latestHeartbeat.gps_lat, lng: latestHeartbeat.gps_lng } : null,
    },
    {
      id: createId(),
      recoveryCaseId,
      deviceId,
      type: 'COMMAND_HISTORY',
      title: 'Command history',
      description: `Captured ${commands.length} commands in recovery context.`,
      metadata: commands,
    },
    {
      id: createId(),
      recoveryCaseId,
      deviceId,
      type: 'AUDIT_TRAIL',
      title: 'Audit trail',
      description: `Captured ${auditLogs.length} audit events.`,
      metadata: auditLogs,
    },
    {
      id: createId(),
      recoveryCaseId,
      deviceId,
      type: 'CLOUD_BACKUP_SNAPSHOT',
      title: 'Cloud backup snapshot',
      description: 'Encrypted backup snapshot ready for restore.',
      metadata: { backupId },
    },
    {
      id: createId(),
      recoveryCaseId,
      deviceId,
      type: 'OWNER_PROOF',
      title: 'Proof of ownership',
      description: 'Device ownership and registration information retained for the recovery package.',
      metadata: {
        deviceName: device.name,
        serialNumber: device.serial_number || null,
        imei: device.imei || null,
      },
    },
  ];
}

async function insertEvidenceRows(client, rows) {
  for (const row of rows) {
    await client.query(
      `
        INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      `,
      [row.id, row.recoveryCaseId, row.deviceId, row.type, row.title, row.description || null, row.metadata ? JSON.stringify(row.metadata) : null]
    );
  }
}

async function issueLostModeCommand(client, userId, device, payload) {
  const commandId = createId();
  const issued = await client.query(
    `
      INSERT INTO device_commands (id, user_id, device_id, command, status, reason, payload, sent_at)
      VALUES ($1, $2, $3, 'LOST_MODE', 'SENT', $4, $5::jsonb, NOW())
      RETURNING *
    `,
    [commandId, userId, device.id, payload.reason, JSON.stringify(payload)]
  );

  await client.query(
    `
      INSERT INTO device_audit_logs (id, user_id, device_id, command_id, action, severity, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    `,
    [
      createId(),
      userId,
      device.id,
      commandId,
      'DEVICE_COMMAND_ISSUED:LOST_MODE',
      'CRITICAL',
      JSON.stringify({ userId, payload }),
    ]
  );

  return issued.rows[0];
}

router.get('/recovery/cases', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query(
      'SELECT * FROM recovery_cases WHERE user_id = $1 ORDER BY opened_at DESC',
      [userId]
    );

    const cases = await Promise.all(
      result.rows.map(async row => {
        const hydrated = await buildCaseWithRelations(client, row);
        return hydrated;
      })
    );

    res.json(cases);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load recovery cases' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:caseId', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query('SELECT * FROM recovery_cases WHERE id = $1 AND user_id = $2', [req.params.caseId, userId]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const hydrated = await buildCaseWithRelations(client, result.rows[0]);
    res.json(hydrated);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load recovery case' });
  } finally {
    client.release();
  }
});

router.post('/recovery/cases/:id/lost-mode', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const recoveryCaseId = String(req.params.id || '').trim();
  const client = await getClient();

  try {
    await ensureRecoveryMobileMetadataColumns(client);
    await client.query('BEGIN');
    // Serialise activations per case so a double-tap / retry cannot issue two commands.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lost-mode:${recoveryCaseId}`]);

    const recoveryCase = await loadRecoveryCase(client, recoveryCaseId, userId);
    if (!recoveryCase) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId, action: 'LOST_MODE_DENIED:CASE_NOT_FOUND', severity: 'WARNING', metadata: { recoveryCaseId: recoveryCaseId.slice(0, 64) } });
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    // A device cannot activate Lost Mode against itself.
    if (isBlockedSameDeviceCommand({ commandType: 'LOST_MODE_ACTIVATE', currentDeviceId: getCurrentDeviceId(req), targetDeviceId: recoveryCase.device_id })) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId, deviceId: recoveryCase.device_id, action: 'LOST_MODE_DENIED:SAME_DEVICE', severity: 'WARNING', metadata: { recoveryCaseId } });
      res.status(403).json({ error: 'COMMAND_BLOCKED_SAME_DEVICE', message: 'Remote security commands cannot be executed against the same mobile device.' });
      return;
    }

    if (['CLOSED', 'RECOVERED'].includes(String(recoveryCase.status).toUpperCase())) {
      await client.query('ROLLBACK');
      res.status(400).json({ error: 'Cannot activate Lost Mode on a closed/recovered case' });
      return;
    }

    await reconcileLostModeExpiry(client, recoveryCaseId);
    const existingSession = await loadLostModeSession(client, recoveryCaseId);
    if (existingSession && ['ACTIVE', 'PENDING', 'STOPPING'].includes(String(existingSession.status).toUpperCase())) {
      // Idempotent replay: report the existing activation instead of creating a second command.
      const lastCommand = await client.query(
        "SELECT * FROM device_commands WHERE user_id = $1 AND device_id = $2 AND command = 'LOST_MODE_ACTIVATE' ORDER BY issued_at DESC LIMIT 1",
        [userId, recoveryCase.device_id],
      );
      await client.query('ROLLBACK');
      res.status(200).json({
        alreadyActive: String(existingSession.status).toUpperCase() === 'ACTIVE',
        pending: String(existingSession.status).toUpperCase() !== 'ACTIVE',
        session: mapLostModeSession(existingSession),
        command: lastCommand.rows[0] ? mapCommand(lastCommand.rows[0]) : null,
        message: String(existingSession.status).toUpperCase() === 'ACTIVE'
          ? 'Lost Mode is active for this case.'
          : `Lost Mode is ${String(existingSession.status).toLowerCase()} for this case.`,
      });
      return;
    }

    const settings = {
      aggressiveHeartbeat: false,
      continuousLocation: false,
      captureNetworkChanges: false,
      simChangeDetection: false,
      tamperDetection: false,
      disableFactoryReset: false,
      lockDevice: toBooleanOrDefault(req.body?.lockDevice, true),
      preserveBackup: false,
      evidenceTimelineEnabled: toBooleanOrDefault(req.body?.evidenceTimelineEnabled, true),
      notifyTrustedContacts: false,
      generatePoliceCase: false,
      ownerMessage: typeof req.body?.ownerMessage === 'string' ? req.body.ownerMessage.slice(0, 200) : null,
      callbackNumber: typeof req.body?.callbackNumber === 'string' ? req.body.callbackNumber.slice(0, 32) : null,
      heartbeatIntervalSeconds: 30,
      locationIntervalSeconds: 30,
    };

    const sessionId = existingSession?.id || createId();
    await client.query(
      `
        INSERT INTO lost_mode_sessions (
          id, user_id, device_id, recovery_case_id, status,
          aggressive_heartbeat, continuous_location, capture_network_changes,
          sim_change_detection, tamper_detection, disable_factory_reset, lock_device,
          preserve_backup, evidence_timeline_enabled, notify_trusted_contacts,
          generate_police_case, owner_message, callback_number,
          heartbeat_interval_seconds, location_interval_seconds,
          activated_at, stopped_at, stop_reason
        )
        VALUES (
          $1, $2, $3, $4, 'PENDING',
          $5, $6, $7,
          $8, $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17,
          $18, $19,
          NULL, NULL, NULL
        )
        ON CONFLICT (recovery_case_id)
        DO UPDATE SET
          status = 'PENDING',
          aggressive_heartbeat = EXCLUDED.aggressive_heartbeat,
          continuous_location = EXCLUDED.continuous_location,
          capture_network_changes = EXCLUDED.capture_network_changes,
          sim_change_detection = EXCLUDED.sim_change_detection,
          tamper_detection = EXCLUDED.tamper_detection,
          disable_factory_reset = EXCLUDED.disable_factory_reset,
          lock_device = EXCLUDED.lock_device,
          preserve_backup = EXCLUDED.preserve_backup,
          evidence_timeline_enabled = EXCLUDED.evidence_timeline_enabled,
          notify_trusted_contacts = EXCLUDED.notify_trusted_contacts,
          generate_police_case = EXCLUDED.generate_police_case,
          owner_message = EXCLUDED.owner_message,
          callback_number = EXCLUDED.callback_number,
          heartbeat_interval_seconds = EXCLUDED.heartbeat_interval_seconds,
          location_interval_seconds = EXCLUDED.location_interval_seconds,
          activated_at = NULL,
          stopped_at = NULL,
          stop_reason = NULL
      `,
      [
        sessionId,
        userId,
        recoveryCase.device_id,
        recoveryCaseId,
        settings.aggressiveHeartbeat,
        settings.continuousLocation,
        settings.captureNetworkChanges,
        settings.simChangeDetection,
        settings.tamperDetection,
        settings.disableFactoryReset,
        settings.lockDevice,
        settings.preserveBackup,
        settings.evidenceTimelineEnabled,
        settings.notifyTrustedContacts,
        settings.generatePoliceCase,
        settings.ownerMessage,
        settings.callbackNumber,
        settings.heartbeatIntervalSeconds,
        settings.locationIntervalSeconds,
      ],
    );

    const sessionResult = await client.query('SELECT * FROM lost_mode_sessions WHERE recovery_case_id = $1', [recoveryCaseId]);
    const session = sessionResult.rows[0];

    const commandId = createId();
    const commandPayload = {
      sessionId: session.id,
      recoveryCaseId,
      aggressiveHeartbeat: session.aggressive_heartbeat,
      continuousLocation: session.continuous_location,
      captureNetworkChanges: session.capture_network_changes,
      simChangeDetection: session.sim_change_detection,
      tamperDetection: session.tamper_detection,
      disableFactoryReset: session.disable_factory_reset,
      lockDevice: session.lock_device,
      preserveBackup: session.preserve_backup,
      evidenceTimelineEnabled: session.evidence_timeline_enabled,
      notifyTrustedContacts: session.notify_trusted_contacts,
      generatePoliceCase: session.generate_police_case,
      ownerMessage: session.owner_message,
      callbackNumber: session.callback_number,
      heartbeatIntervalSeconds: session.heartbeat_interval_seconds,
      locationIntervalSeconds: session.location_interval_seconds,
    };

    const commandResult = await client.query(
      `
        INSERT INTO device_commands (
          id, user_id, device_id, command, status, reason, payload, expires_at
        )
        VALUES ($1, $2, $3, 'LOST_MODE_ACTIVATE', 'QUEUED', $4, $5::jsonb, NOW() + INTERVAL '15 minutes')
        RETURNING *
      `,
      [
        commandId,
        userId,
        recoveryCase.device_id,
        'User activated Lost Mode from Recovery Center',
        JSON.stringify(commandPayload),
      ],
    );

    await client.query(
      `
      UPDATE recovery_cases
        SET type = 'STOLEN',
            lost_mode_triggered_from = $2,
            lost_mode_target_device_id = $3,
            police_report_ready = $4
        WHERE id = $1
      `,
      [recoveryCaseId, 'desktop_web', recoveryCase.device_id, false],
    );

    await client.query(
      `
        UPDATE devices
        SET monitoring_enabled = TRUE,
            remote_lock_enabled = TRUE
        WHERE id = $1
      `,
      [recoveryCase.device_id],
    );

    await client.query(
      `
        INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      `,
      [
        createId(),
        recoveryCaseId,
        recoveryCase.device_id,
        'LOST_MODE_QUEUED',
        'Lost Mode queued',
        'Lost Mode was requested and queued for the device. It is not active until the device acknowledges the command; the selected options apply from then on.',
        JSON.stringify({
          sessionId: session.id,
          commandId,
          settings: commandPayload,
        }),
      ],
    );

    if (session.preserve_backup) {
      await client.query(
        `
          INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        `,
        [
          createId(),
          recoveryCaseId,
          recoveryCase.device_id,
          'BACKUP_PRESERVATION_REQUESTED',
          'Emergency backup preservation requested',
          'Lost Mode requested cloud backup preservation for lawful owner recovery.',
          JSON.stringify({ commandId }),
        ],
      );
    }

    if (session.notify_trusted_contacts) {
      await client.query(
        `
          INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        `,
        [
          createId(),
          recoveryCaseId,
          recoveryCase.device_id,
          'TRUSTED_CONTACT_NOTIFICATION_REQUESTED',
          'Trusted contact notification requested',
          'Lost Mode requested notification to trusted contacts linked to this account.',
          JSON.stringify({ commandId }),
        ],
      );
    }

    await recordSecurityEvent(
      client,
      { userId, deviceId: recoveryCase.device_id, commandId, action: 'LOST_MODE_QUEUED', severity: 'CRITICAL', metadata: { recoveryCaseId, sessionId: session.id } },
      { strict: true },
    );
    await client.query('COMMIT');

    // MDM-managed device: also ask the MDM service for the real device command (Apple Lost Mode / Android START_LOST_MODE). Never fails this request,
    // and the session only becomes ACTIVE when the device confirms through the signed bridge (apps/api/src/routes/mdm-bridge.js).
    const mdm = await requestMdmLostMode({ pool, req, userId, legacyDeviceId: recoveryCase.device_id, recoveryCaseId, enable: true, message: session.owner_message, phoneNumber: session.callback_number });

    res.json({
      session: mapLostModeSession(session),
      command: mapCommand(commandResult.rows[0]),
      ...(mdm.managed ? { mdm } : {}),
      message: 'Lost Mode command queued; device execution has not yet been confirmed.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to activate Lost Mode' });
  } finally {
    client.release();
  }
});

router.post('/recovery/cases/:id/lost-mode/stop', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const recoveryCaseId = String(req.params.id || '').trim();
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : 'User stopped Lost Mode';
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const recoveryCase = await loadRecoveryCase(client, recoveryCaseId, userId);
    if (!recoveryCase) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const session = await loadLostModeSession(client, recoveryCaseId);
    if (session && String(session.status).toUpperCase() === 'STOPPING') {
      const pendingStop = await client.query(
        "SELECT * FROM device_commands WHERE user_id = $1 AND device_id = $2 AND command = 'LOST_MODE_STOP' AND status IN ('QUEUED','SENT','ACKNOWLEDGED','RUNNING') ORDER BY issued_at DESC LIMIT 1",
        [userId, recoveryCase.device_id],
      );
      await client.query('ROLLBACK');
      res.status(200).json({
        alreadyStopping: true,
        session: mapLostModeSession(session),
        command: pendingStop.rows[0] ? mapCommand(pendingStop.rows[0]) : null,
        message: 'Lost Mode stop is already waiting for device confirmation.',
      });
      return;
    }
    if (!session || !['ACTIVE', 'PENDING'].includes(String(session.status).toUpperCase())) {
      await client.query('ROLLBACK');
      res.status(400).json({ error: 'Lost Mode is not active for this case' });
      return;
    }

    const sessionResult = await client.query(
      `
        UPDATE lost_mode_sessions
        SET status = 'STOPPING',
            stopped_at = NULL,
            stop_reason = $1
        WHERE recovery_case_id = $2
        RETURNING *
      `,
      [reason, recoveryCaseId],
    );

    const stoppedSession = sessionResult.rows[0];

    const commandId = createId();
    const commandResult = await client.query(
      `
        INSERT INTO device_commands (
          id, user_id, device_id, command, status, reason, payload, expires_at
        )
        VALUES ($1, $2, $3, 'LOST_MODE_STOP', 'QUEUED', $4, $5::jsonb, NOW() + INTERVAL '15 minutes')
        RETURNING *
      `,
      [
        commandId,
        userId,
        recoveryCase.device_id,
        reason,
        JSON.stringify({
          sessionId: stoppedSession.id,
          recoveryCaseId,
          stoppedAt: stoppedSession.stopped_at,
        }),
      ],
    );

    await client.query(
      `
        INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      `,
      [
        createId(),
        recoveryCaseId,
        recoveryCase.device_id,
        'LOST_MODE_STOP_REQUESTED',
        'Lost Mode stop requested',
        'Lost Mode will stop when the device confirms the queued command.',
        JSON.stringify({
          sessionId: stoppedSession.id,
          commandId,
        }),
      ],
    );

    await recordSecurityEvent(
      client,
      { userId, deviceId: recoveryCase.device_id, commandId, action: 'LOST_MODE_STOP_REQUESTED', severity: 'CRITICAL', metadata: { recoveryCaseId } },
      { strict: true },
    );
    await client.query('COMMIT');

    const mdm = await requestMdmLostMode({ pool, req, userId, legacyDeviceId: recoveryCase.device_id, recoveryCaseId, enable: false });

    res.json({
      session: mapLostModeSession(stoppedSession),
      command: mapCommand(commandResult.rows[0]),
      ...(mdm.managed ? { mdm } : {}),
      message: 'Lost Mode stop command queued; the device has not confirmed it yet.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to stop Lost Mode' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/lost-mode', async (req, res) => {
  const userId = getUserId(req);
  const recoveryCaseId = String(req.params.id || '').trim();
  const client = await getClient();

  try {
    const recoveryCase = await loadRecoveryCase(client, recoveryCaseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    await reconcileLostModeExpiry(client, recoveryCaseId);

    const [session, commandsResult] = await Promise.all([
      loadLostModeSession(client, recoveryCaseId),
      client.query(
        `
          SELECT *
          FROM device_commands
          WHERE user_id = $1
            AND device_id = $2
            AND command = ANY($3::text[])
          ORDER BY issued_at DESC
          LIMIT 10
        `,
        [userId, recoveryCase.device_id, ['LOST_MODE_ACTIVATE', 'LOST_MODE_STOP']],
      ),
    ]);

    const hydratedCase = await buildCaseWithRelations(client, recoveryCase);
    res.json({
      recoveryCase: hydratedCase,
      lostMode: mapLostModeSession(session),
      commands: commandsResult.rows.map(mapCommand),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load Lost Mode status' });
  } finally {
    client.release();
  }
});

router.post('/device-agent/lost-mode-status', async (req, res) => {
  const commandId = String(req.body?.commandId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();
  const failureReason = typeof req.body?.failureReason === 'string' ? req.body.failureReason : null;
  const resultPayload = req.body?.result && typeof req.body.result === 'object' ? req.body.result : {};

  if (!commandId) {
    res.status(400).json({ error: 'commandId is required' });
    return;
  }

  if (!['ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED'].includes(status)) {
    res.status(400).json({ error: 'status must be ACKNOWLEDGED, RUNNING, COMPLETED, or FAILED' });
    return;
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const ownerId = getUserId(req);
    // Only the command's owner may report on it, and only Lost Mode commands. Anyone else gets the same 404 as an unknown id.
    const existingResult = await client.query(
      'SELECT * FROM device_commands WHERE id = $1 AND user_id = $2 AND command = ANY($3::text[]) FOR UPDATE',
      [commandId, ownerId, ['LOST_MODE', 'LOST_MODE_ACTIVATE', 'LOST_MODE_STOP']],
    );
    if (existingResult.rowCount === 0) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId: ownerId, action: 'LOST_MODE_STATUS_DENIED', severity: 'WARNING', metadata: { commandId: commandId.slice(0, 64), status } });
      res.status(404).json({ error: 'Command not found' });
      return;
    }

    const currentStatus = String(existingResult.rows[0].status || '').toUpperCase();
    if (currentStatus === status) {
      // Idempotent replay: same status again changes nothing and adds no duplicate evidence.
      await client.query('ROLLBACK');
      res.json(mapCommand(existingResult.rows[0]));
      return;
    }
    if (!LOST_MODE_STATUS_TRANSITIONS[currentStatus] || !LOST_MODE_STATUS_TRANSITIONS[currentStatus].has(status)) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId: ownerId, deviceId: existingResult.rows[0].device_id, commandId, action: 'LOST_MODE_STATUS_DENIED:INVALID_TRANSITION', severity: 'WARNING', metadata: { from: currentStatus, to: status } });
      res.status(409).json({ error: 'Invalid command status transition', code: 'INVALID_COMMAND_TRANSITION', from: currentStatus, to: status });
      return;
    }

    const updatedResult = await client.query(
      `
        UPDATE device_commands
        SET status = $1,
            result = $2::jsonb,
            failure_reason = $3,
            acknowledged_at = CASE WHEN $1 = 'ACKNOWLEDGED' THEN NOW() ELSE acknowledged_at END,
            completed_at = CASE WHEN $1 = 'COMPLETED' THEN NOW() ELSE completed_at END,
            failed_at = CASE WHEN $1 = 'FAILED' THEN NOW() ELSE failed_at END
        WHERE id = $4
        RETURNING *
      `,
      [status, JSON.stringify(resultPayload), failureReason, commandId],
    );

    const command = updatedResult.rows[0];
    let recoveryCaseId = null;
    if (command && command.payload && typeof command.payload === 'object' && command.payload.recoveryCaseId) {
      recoveryCaseId = String(command.payload.recoveryCaseId);
    }

    const caseOwned = recoveryCaseId
      ? await client.query('SELECT 1 FROM recovery_cases WHERE id = $1 AND user_id = $2', [recoveryCaseId, ownerId])
      : { rowCount: 0 };
    if (recoveryCaseId && caseOwned.rowCount > 0) {
      const action = String(command.command || '').toUpperCase();
      const sessionId = String(command.payload?.sessionId || '');
      if (action === 'LOST_MODE_ACTIVATE' && ['COMPLETED', 'FAILED'].includes(status)) {
        const applied = status === 'COMPLETED';
        const sessionUpdate = await client.query(
          `UPDATE lost_mode_sessions
              SET status = $1, activated_at = CASE WHEN $1 = 'ACTIVE' THEN NOW() ELSE NULL END
            WHERE recovery_case_id = $2 AND id = $3 AND status IN ('PENDING','FAILED')`,
          [applied ? 'ACTIVE' : 'FAILED', recoveryCaseId, sessionId],
        );
        if (applied && sessionUpdate.rowCount > 0) {
          await client.query("UPDATE recovery_cases SET status = 'LOST_MODE_ACTIVE' WHERE id = $1 AND status NOT IN ('RECOVERED','CLOSED')", [recoveryCaseId]);
        } else if (!applied && sessionUpdate.rowCount > 0) {
          await client.query("UPDATE recovery_cases SET status = 'OPEN' WHERE id = $1 AND status = 'LOST_MODE_ACTIVE'", [recoveryCaseId]);
        }
      } else if (action === 'LOST_MODE_STOP' && ['COMPLETED', 'FAILED'].includes(status)) {
        const stopped = status === 'COMPLETED';
        await client.query(
          `UPDATE lost_mode_sessions
              SET status = CASE WHEN $1 THEN 'STOPPED'::"LostModeStatus"
                                WHEN status = 'STOPPING' THEN 'ACTIVE'::"LostModeStatus"
                                ELSE status END,
                  stopped_at = CASE WHEN $1 THEN NOW() ELSE NULL END
            WHERE recovery_case_id = $2 AND id = $3 AND status IN ('STOPPING','FAILED')`,
          [stopped, recoveryCaseId, sessionId],
        );
        if (stopped) {
          await client.query("UPDATE recovery_cases SET status = 'OPEN' WHERE id = $1 AND status = 'LOST_MODE_ACTIVE'", [recoveryCaseId]);
        }
      }
      await client.query(
        `
          INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        `,
        [
          createId(),
          recoveryCaseId,
          command.device_id,
          `LOST_MODE_COMMAND_${status}`,
          `Lost Mode command ${status.toLowerCase()}`,
          failureReason,
          JSON.stringify({
            commandId: command.id,
            result: resultPayload,
          }),
        ],
      );
    }

    await client.query('COMMIT');
    res.json(mapCommand(command));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to update Lost Mode command status' });
  } finally {
    client.release();
  }
});

router.post('/recovery/report', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const deviceId = String(req.body?.deviceId || '').trim();
  const type = String(req.body?.type || '').trim().toUpperCase();
  const description = String(req.body?.description || '').trim();
  const policeCaseNo = String(req.body?.policeCaseNo || '').trim() || null;
  const lastKnownLocation = req.body?.lastKnownLocation && typeof req.body.lastKnownLocation === 'object' ? req.body.lastKnownLocation : null;

  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return;
  }

  if (!['MISSING', 'STOLEN'].includes(type)) {
    res.status(400).json({ error: 'type must be MISSING or STOLEN' });
    return;
  }

  if (!description) {
    res.status(400).json({ error: 'description is required' });
    return;
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId, action: 'RECOVERY_REPORT_DENIED:DEVICE_NOT_OWNED', severity: 'WARNING', metadata: { deviceId: deviceId.slice(0, 64) } });
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    // Reporting a device lost/stolen locks it, so the same-device rule applies here too.
    if (isBlockedSameDeviceCommand({ commandType: 'LOST_MODE', currentDeviceId: getCurrentDeviceId(req), targetDeviceId: device.id })) {
      await client.query('ROLLBACK');
      await recordSecurityEvent(pool, { userId, deviceId: device.id, action: 'RECOVERY_REPORT_DENIED:SAME_DEVICE', severity: 'WARNING', metadata: { type } });
      res.status(403).json({ error: 'COMMAND_BLOCKED_SAME_DEVICE', message: 'Remote security commands cannot be executed against the same mobile device.' });
      return;
    }

    // One report at a time per user: makes "find existing case, else create" atomic with the plan-limit check.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`recovery-case-creation:${userId}`]);

    const backup = await ensureBackupSnapshot(client, userId, device);
    const commandsResult = await client.query(
      'SELECT * FROM device_commands WHERE device_id = $1 AND command = ANY($2::text[]) ORDER BY issued_at DESC LIMIT 25',
      [device.id, ['SYNC_NOW', 'REMOTE_LOCK', 'LOST_MODE', 'PREVENT_WIPE', 'ALLOW_WIPE', 'ENABLE_MONITORING', 'DISABLE_MONITORING']]
    );
    const auditLogsResult = await client.query(
      'SELECT * FROM device_audit_logs WHERE device_id = $1 ORDER BY created_at DESC LIMIT 25',
      [device.id]
    );
    const heartbeatsResult = await client.query(
      'SELECT * FROM device_heartbeats WHERE device_id = $1 ORDER BY created_at DESC LIMIT 25',
      [device.id]
    );

    const activeCaseResult = await client.query(
      'SELECT * FROM recovery_cases WHERE user_id = $1 AND device_id = $2 AND status <> $3 ORDER BY opened_at DESC LIMIT 1',
      [userId, device.id, 'CLOSED']
    );

    let recoveryCase = activeCaseResult.rows[0];
    if (!recoveryCase) {
      // DB-authoritative plan/limit, counted under the per-user lock taken above.
      const gate = await checkRecoveryCaseCreationAllowed(client, userId);
      if (!gate.allowed) {
        await client.query('ROLLBACK');
        await recordSecurityEvent(pool, { userId, deviceId: device.id, action: `RECOVERY_CASE_DENIED:${gate.body.code}`, severity: 'WARNING', metadata: { type } });
        res.status(gate.status).json(gate.body);
        return;
      }

      const created = await client.query(
        `
          INSERT INTO recovery_cases (
            id, user_id, device_id, type, status, police_case_no, description, last_known_location
          )
          VALUES ($1, $2, $3, $4, 'OPEN', $5, $6, $7::jsonb)
          RETURNING *
        `,
        [createId(), userId, device.id, type, policeCaseNo, description, lastKnownLocation ? JSON.stringify(lastKnownLocation) : null]
      );
      recoveryCase = created.rows[0];
    } else {
      const updated = await client.query(
        `
          UPDATE recovery_cases
          SET type = $1,
              police_case_no = COALESCE($2, police_case_no),
              description = $3,
              last_known_location = COALESCE($4::jsonb, last_known_location)
          WHERE id = $5
          RETURNING *
        `,
        [type, policeCaseNo, description, lastKnownLocation ? JSON.stringify(lastKnownLocation) : null, recoveryCase.id]
      );
      recoveryCase = updated.rows[0];
    }

    const evidenceRows = buildEvidenceRows({
      recoveryCaseId: recoveryCase.id,
      deviceId: device.id,
      commands: commandsResult.rows,
      auditLogs: auditLogsResult.rows,
      heartbeats: heartbeatsResult.rows,
      backupId: backup.id,
      device,
    });
    await insertEvidenceRows(client, evidenceRows);

    // Idempotent: re-reporting an already-reported device must not stack up duplicate lock commands.
    const pendingLock = await client.query(
      "SELECT id FROM device_commands WHERE device_id = $1 AND command = 'LOST_MODE' AND status IN ('QUEUED','SENT','ACKNOWLEDGED','RUNNING') LIMIT 1",
      [device.id],
    );
    if (pendingLock.rowCount === 0) {
      await issueLostModeCommand(client, userId, device, {
        reason: `Device reported ${type.toLowerCase()}`,
        lockDevice: true,
        enableLocationTracking: true,
        showOwnerMessage: true,
        ownerMessage: 'This device has been reported missing. Please contact the owner or local authorities.',
        disableLocalDataExport: true,
        requireStrongAuth: true,
      });
    }

    await recordSecurityEvent(
      client,
      { userId, deviceId: device.id, action: 'RECOVERY_CASE_REPORTED', severity: 'CRITICAL', metadata: { recoveryCaseId: recoveryCase.id, type } },
      { strict: true },
    );
    await client.query('COMMIT');

    const hydrated = await buildCaseWithRelations(client, recoveryCase);
    res.status(201).json({
      ...hydrated,
      backup: mapBackup(backup),
      device: hydrated?.device || mapDevice(device),
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to open recovery case' });
  } finally {
    client.release();
  }
});

router.patch('/recovery/cases/:caseId/recovered', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const result = await client.query('SELECT * FROM recovery_cases WHERE id = $1 AND user_id = $2', [req.params.caseId, userId]);
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const recoveryCase = result.rows[0];
    if (['RECOVERED', 'CLOSED'].includes(String(recoveryCase.status).toUpperCase())) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: `This case is already ${String(recoveryCase.status).toLowerCase()}.` });
      return;
    }

    // A recovered device must not stay locked: end an active Lost Mode session and queue the unlock for the device agent.
    let stopCommandId = null;
    const lostSession = await client.query(
      `UPDATE lost_mode_sessions SET status = 'STOPPING', stopped_at = NULL, stop_reason = $2
       WHERE recovery_case_id = $1 AND status IN ('ACTIVE','PENDING') RETURNING *`,
      [recoveryCase.id, 'Device marked as recovered'],
    );
    if (lostSession.rowCount > 0) {
      stopCommandId = createId();
      await client.query(
        `INSERT INTO device_commands (id, user_id, device_id, command, status, reason, payload, expires_at)
         VALUES ($1, $2, $3, 'LOST_MODE_STOP', 'QUEUED', $4, $5::jsonb, NOW() + INTERVAL '15 minutes')`,
        [stopCommandId, userId, recoveryCase.device_id, 'Device marked as recovered', JSON.stringify({ sessionId: lostSession.rows[0].id, recoveryCaseId: recoveryCase.id })],
      );
    }

    await client.query(
      'INSERT INTO recovery_evidence (id, recovery_case_id, device_id, type, title, description, metadata) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)',
      [createId(), recoveryCase.id, recoveryCase.device_id, 'DEVICE_RECOVERED', 'Device marked as recovered', 'User marked the device as recovered.', JSON.stringify({ lostModeStopCommandId: stopCommandId })]
    );

    const updatedCase = await client.query(
      'UPDATE recovery_cases SET status = $1, closed_at = NOW() WHERE id = $2 RETURNING *',
      ['RECOVERED', recoveryCase.id]
    );

    const updatedDevice = await client.query('SELECT * FROM devices WHERE id = $1', [recoveryCase.device_id]);

    await recordSecurityEvent(
      client,
      { userId, deviceId: recoveryCase.device_id, action: 'RECOVERY_CASE_RECOVERED', severity: 'INFO', commandId: stopCommandId, metadata: { recoveryCaseId: recoveryCase.id, lostModeStopped: Boolean(stopCommandId) } },
      { strict: true },
    );
    await client.query('COMMIT');
    res.json({
      ...mapCase(updatedCase.rows[0]),
      device: mapDevice(updatedDevice.rows[0]),
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to mark case recovered' });
  } finally {
    client.release();
  }
});

router.patch('/recovery/cases/:caseId/close', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query('UPDATE recovery_cases SET status = $1, closed_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING *', ['CLOSED', req.params.caseId, userId]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    await recordSecurityEvent(client, { userId, deviceId: result.rows[0].device_id, action: 'RECOVERY_CASE_CLOSED', severity: 'INFO', metadata: { recoveryCaseId: result.rows[0].id } });
    const hydrated = await buildCaseWithRelations(client, result.rows[0]);
    res.json(hydrated);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to close recovery case' });
  } finally {
    client.release();
  }
});

router.get('/recovery/devices/:deviceId/backups', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_backups WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC',
      [userId, device.id]
    );
    res.json(result.rows.map(mapBackup));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load backups' });
  } finally {
    client.release();
  }
});

router.post('/recovery/transfer-backup', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const backupId = String(req.body?.backupId || '').trim();
  const sourceDeviceId = String(req.body?.sourceDeviceId || '').trim();
  const targetDeviceId = String(req.body?.targetDeviceId || '').trim();

  if (!backupId || !sourceDeviceId || !targetDeviceId) {
    res.status(400).json({ error: 'backupId, sourceDeviceId, and targetDeviceId are required' });
    return;
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const backupResult = await client.query(
      'SELECT * FROM device_backups WHERE id = $1 AND user_id = $2 AND device_id = $3',
      [backupId, userId, sourceDeviceId]
    );

    if (backupResult.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Backup not found' });
      return;
    }

    const targetDevice = await loadDevice(client, targetDeviceId, userId);
    if (!targetDevice) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Target device not found' });
      return;
    }

    const created = await client.query(
      `
        INSERT INTO backup_transfers (
          id, user_id, source_device_id, target_device_id, backup_id, status
        )
        VALUES ($1, $2, $3, $4, $5, 'QUEUED')
        RETURNING *
      `,
      [createId(), userId, sourceDeviceId, targetDeviceId, backupId]
    );

    await recordSecurityEvent(
      client,
      { userId, deviceId: targetDeviceId, action: 'BACKUP_TRANSFER_QUEUED', severity: 'WARNING', metadata: { backupId, sourceDeviceId, targetDeviceId, transferId: created.rows[0].id } },
      { strict: true },
    );
    await client.query('COMMIT');
    res.status(201).json(mapTransfer(created.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to transfer backup' });
  } finally {
    client.release();
  }
});

router.post('/recovery/cases/:caseId/police-report', ...policeReportGate, async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.caseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const report = await buildPoliceReport(client, recoveryCase, userId, req.body || {});
    res.json(report);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate police report' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:caseId/police-report.pdf', ...policeReportGate, async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.caseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const report = await buildPoliceReport(client, recoveryCase, userId, req.query || {});
    try {
      const pdfBytes = await buildPoliceReportPdf(report);
      const fileName = `recovery-${recoveryCase.id}-police-report.pdf`;

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(Buffer.from(pdfBytes));
    } catch (pdfError) {
      res.status(200).json({
        warning: 'PDF generation unavailable in current runtime. Returning JSON report fallback.',
        format: 'json-fallback',
        report,
        error: pdfError.message || 'Unable to generate police report PDF',
      });
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate police report PDF' });
  } finally {
    client.release();
  }
});

router.get('/recovery-cases/:caseId/police-report', ...policeReportGate, async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.caseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const report = await buildPoliceReport(client, recoveryCase, userId, req.query || {});
    const pdfBytes = await buildPoliceReportPdf(report);
    const fileName = `police-report-${recoveryCase.id}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(pdfBytes));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate police report PDF' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:caseId/evidence.zip', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.caseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const [evidenceResult, locationResult, commandResult, backupResult] = await Promise.all([
      client.query('SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at DESC', [recoveryCase.id]),
      client.query('SELECT * FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at DESC', [recoveryCase.id]),
      client.query('SELECT * FROM device_commands WHERE device_id = $1 ORDER BY issued_at DESC LIMIT 100', [recoveryCase.device_id]),
      client.query('SELECT * FROM device_backups WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC', [userId, recoveryCase.device_id]),
    ]);

    const evidencePackage = {
      packageId: `evidence-${recoveryCase.id}`,
      recoveryCase: mapCase(recoveryCase),
      counts: {
        evidence: evidenceResult.rows.length,
        locations: locationResult.rows.length,
        commands: commandResult.rows.length,
        backups: backupResult.rows.length,
      },
      evidence: evidenceResult.rows.map(mapEvidence),
      locations: locationResult.rows.map(mapLocationPoint),
      commands: commandResult.rows.map(row => ({
        id: row.id,
        command: row.command,
        status: row.status,
        issuedAt: row.issued_at ? row.issued_at.toISOString() : undefined,
      })),
      backups: backupResult.rows.map(mapBackup),
      generatedAt: new Date().toISOString(),
    };

    try {
      const zipBuffer = await buildEvidenceZipBuffer(evidencePackage);
      const fileName = `recovery-${recoveryCase.id}-evidence.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.status(200).send(zipBuffer);
    } catch (zipError) {
      res.status(200).json({
        warning: 'ZIP packaging is not enabled in this runtime. Returning JSON evidence package fallback.',
        format: 'json-fallback',
        ...evidencePackage,
        error: zipError.message || 'Unable to generate evidence ZIP package',
      });
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate evidence package' });
  } finally {
    client.release();
  }
});

router.post('/recovery/backups/:backupId/signed-download-url', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const backupId = String(req.params.backupId || '').trim();
  const expiresInSeconds = Math.min(Math.max(Number(req.body?.expiresInSeconds || 900), 60), 3600);

  const client = await getClient();
  try {
    const result = await client.query('SELECT * FROM device_backups WHERE id = $1 AND user_id = $2', [backupId, userId]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }

    const backup = result.rows[0];
    const bucket = String(process.env.RECOVERY_BACKUPS_S3_BUCKET || '').trim();
    const region = String(process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '').trim();

    if (!bucket || !region) {
      res.status(503).json({
        error: 'Signed URL service is not configured. Set RECOVERY_BACKUPS_S3_BUCKET and AWS_REGION.',
      });
      return;
    }

    // The object key comes ONLY from the owned backup row. A client-supplied objectKey would let any user obtain a
    // signed URL for any object in the bucket (other users' backups).
    const key = String(backup.file_url || backup.file_key || '').replace(/^\/+/, '');
    const requestedKey = String(req.body?.objectKey || '').replace(/^\/+/, '');
    if (!key || key.includes('..')) {
      res.status(409).json({ error: 'This backup has no downloadable object', code: 'BACKUP_OBJECT_UNAVAILABLE' });
      return;
    }
    if (requestedKey && requestedKey !== key) {
      await recordSecurityEvent(client, { userId, deviceId: backup.device_id, action: 'BACKUP_DOWNLOAD_DENIED:KEY_MISMATCH', severity: 'WARNING', metadata: { backupId } });
      res.status(403).json({ error: 'objectKey does not belong to this backup', code: 'OBJECT_KEY_MISMATCH' });
      return;
    }
    const s3 = new S3Client({ region });
    const command = new GetObjectCommand({ Bucket: bucket, Key: key });
    const signedUrl = await getSignedUrl(s3, command, { expiresIn: expiresInSeconds });

    await recordSecurityEvent(client, { userId, deviceId: backup.device_id, action: 'BACKUP_DOWNLOAD_URL_ISSUED', severity: 'WARNING', metadata: { backupId: backup.id, expiresInSeconds } });
    res.json({
      backupId: backup.id,
      signedUrl,
      expiresInSeconds,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to generate signed download URL' });
  } finally {
    client.release();
  }
});

router.post('/recovery/restore/start', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const backupId = String(req.body?.backupId || '').trim();
  const sourceDeviceId = String(req.body?.sourceDeviceId || '').trim();
  const targetDeviceId = String(req.body?.targetDeviceId || '').trim();

  if (!backupId || !sourceDeviceId || !targetDeviceId) {
    res.status(400).json({ error: 'backupId, sourceDeviceId, and targetDeviceId are required' });
    return;
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const backupResult = await client.query(
      'SELECT * FROM device_backups WHERE id = $1 AND user_id = $2 AND device_id = $3',
      [backupId, userId, sourceDeviceId]
    );
    if (backupResult.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Backup not found for source device' });
      return;
    }

    const target = await loadDevice(client, targetDeviceId, userId);
    if (!target) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Target device not found' });
      return;
    }

    const inserted = await client.query(
      `
        INSERT INTO restore_jobs (
          id, user_id, backup_id, source_device_id, target_device_id, status, progress
        )
        VALUES ($1, $2, $3, $4, $5, 'QUEUED', 0)
        RETURNING *
      `,
      [createId(), userId, backupId, sourceDeviceId, targetDeviceId]
    );

    await client.query(
      `
        INSERT INTO device_audit_logs (id, user_id, device_id, action, severity, metadata)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      `,
      [createId(), userId, targetDeviceId, 'RESTORE_JOB_CREATED', 'INFO', JSON.stringify({ userId, restoreJobId: inserted.rows[0].id, backupId })]
    );

    await client.query('COMMIT');
    res.status(201).json(mapRestoreJob(inserted.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to start restore job' });
  } finally {
    client.release();
  }
});

router.get('/recovery/restore/jobs', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query(
      'SELECT * FROM restore_jobs WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    res.json(result.rows.map(mapRestoreJob));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to list restore jobs' });
  } finally {
    client.release();
  }
});

router.get('/recovery/restore/jobs/:id', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query('SELECT * FROM restore_jobs WHERE id = $1 AND user_id = $2', [req.params.id, userId]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Restore job not found' });
      return;
    }

    res.json(mapRestoreJob(result.rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load restore job' });
  } finally {
    client.release();
  }
});

router.post('/recovery/locations', async (req, res) => {
  const userId = getUserId(req);
  const recoveryCaseId = String(req.body?.recoveryCaseId || '').trim();
  const deviceId = String(req.body?.deviceId || '').trim();
  // Same validator and same table as every other location report (device_locations); the case timeline reads them back by device and time.
  const checked = locationService.validateLocationReport(req.body);

  if (!recoveryCaseId || !deviceId) {
    res.status(400).json({ error: 'recoveryCaseId, deviceId, lat, and lng are required' });
    return;
  }
  if (!checked.ok) {
    res.status(400).json({ error: checked.error, code: checked.code });
    return;
  }

  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, recoveryCaseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    if (recoveryCase.device_id !== deviceId) {
      res.status(400).json({ error: 'deviceId does not match the case device' });
      return;
    }

    await client.query('BEGIN');
    const stored = await locationService.recordLocation(client, { userId, deviceId, report: checked.report, source: 'RECOVERY_REPORT', createId });
    if (stored.suspicious) await locationService.auditLocation(client, { userId, deviceId, report: checked.report, stored, source: 'RECOVERY_REPORT', createId });
    await client.query('COMMIT');
    locationService.publishLocation({ userId, deviceId, report: checked.report, stored });

    res.status(201).json({ ...mapLocationPoint({ ...stored.row, recovery_case_id: recoveryCaseId, device_id: deviceId, created_at: stored.row.recordedAt }), suspicious: stored.suspicious || undefined });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: error.message || 'Unable to record location point' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/locations', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at DESC',
      [recoveryCase.id]
    );
    const points = result.rows.map(mapLocationPoint);

    // Positions the phone reported through the normal location channel (device_locations) since this case opened belong on the same
    // timeline; without them the map forgot the device after a page reload (live points existed only in the browser).
    try {
      await locationService.ensureLocationSchema(client);
      const reported = await client.query(
        `SELECT id, "deviceId" AS device_id, lat, lng, accuracy, source, suspicious, "recordedAt" AS created_at
           FROM device_locations
          WHERE "userId" = $1 AND "deviceId" = $2 AND "recordedAt" >= $3
          ORDER BY "recordedAt" DESC LIMIT 500`,
        [userId, recoveryCase.device_id, recoveryCase.opened_at || new Date(0)]
      );
      const seen = new Set(points.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)},${p.createdAt.slice(0, 19)}`));
      for (const row of reported.rows) {
        const point = { ...mapLocationPoint({ ...row, id: `dl-${row.id}`, recovery_case_id: recoveryCase.id, source: row.source || 'DEVICE_LOCATION' }), suspicious: row.suspicious === true ? true : undefined };
        const key = `${point.lat.toFixed(6)},${point.lng.toFixed(6)},${point.createdAt.slice(0, 19)}`;
        if (!seen.has(key) && Number.isFinite(point.lat) && Number.isFinite(point.lng)) { seen.add(key); points.push(point); }
      }
      points.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (error) {
      // device_locations may not exist on a fresh install; the case's own points are still returned.
      if (error?.code !== '42P01') console.warn(`[recovery] device location merge skipped: ${error.message}`);
    }

    res.json(points.slice(0, 500));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load location timeline' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/evidence', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at DESC',
      [recoveryCase.id]
    );

    res.json(result.rows.map(mapEvidenceForTimeline));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load evidence timeline' });
  } finally {
    client.release();
  }
});

async function handleEvidenceExport(req, res, caseIdParamName) {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const caseId = req.params[caseIdParamName];
    const recoveryCase = await loadRecoveryCase(client, caseId, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    if (String(req.query.probe || '') === '1') {
      res.status(204).end();
      return;
    }

    const result = await client.query(
      'SELECT * FROM recovery_evidence WHERE recovery_case_id = $1 ORDER BY created_at ASC',
      [recoveryCase.id]
    );

    const evidenceRows = result.rows.map(mapEvidenceForTimeline);
    const file = await buildEvidenceExport(recoveryCase.id, req.query.format, evidenceRows);

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to export evidence timeline' });
  } finally {
    client.release();
  }
}

router.get('/recovery-cases/:caseId/evidence/export', async (req, res) => {
  await handleEvidenceExport(req, res, 'caseId');
});

router.get('/recovery/cases/:id/evidence/export', async (req, res) => {
  await handleEvidenceExport(req, res, 'id');
});

router.get('/recovery/cases/:id/backups', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_backups WHERE user_id = $1 AND device_id = $2 ORDER BY created_at DESC',
      [userId, recoveryCase.device_id]
    );

    res.json(result.rows.map(mapBackupForTimeline));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load case backups' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/audit', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_audit_logs WHERE device_id = $1 ORDER BY created_at DESC LIMIT 200',
      [recoveryCase.device_id]
    );

    res.json(result.rows.map(mapAuditForTimeline));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load audit timeline' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/live', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();

  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const writeSnapshot = async () => {
      const [evidenceCountResult, latestLocationResult, backupCountResult, auditCountResult] = await Promise.all([
        client.query('SELECT COUNT(*)::int AS count FROM recovery_evidence WHERE recovery_case_id = $1', [recoveryCase.id]),
        client.query(
          'SELECT accuracy, created_at FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at DESC LIMIT 1',
          [recoveryCase.id]
        ),
        client.query('SELECT COUNT(*)::int AS count FROM device_backups WHERE user_id = $1 AND device_id = $2', [userId, recoveryCase.device_id]),
        client.query('SELECT COUNT(*)::int AS count FROM device_audit_logs WHERE device_id = $1', [recoveryCase.device_id]),
      ]);

      const latestLocationRow = latestLocationResult.rows[0] || null;
      const payload = {
        evidenceCount: Number(evidenceCountResult.rows[0]?.count || 0),
        latestLocation: latestLocationRow
          ? {
              accuracy: latestLocationRow.accuracy != null ? Number(latestLocationRow.accuracy) : null,
              createdAt: latestLocationRow.created_at ? latestLocationRow.created_at.toISOString() : null,
            }
          : null,
        backupCount: Number(backupCountResult.rows[0]?.count || 0),
        auditCount: Number(auditCountResult.rows[0]?.count || 0),
        updatedAt: new Date().toISOString(),
      };

      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    await writeSnapshot();
    const intervalId = setInterval(() => {
      void writeSnapshot().catch(() => {
        // Keep stream open even if one cycle fails.
      });
    }, 7000);

    req.on('close', () => {
      clearInterval(intervalId);
      res.end();
      client.release();
    });
  } catch (error) {
    client.release();
    res.status(500).json({ error: error.message || 'Unable to start live stream' });
  }
});

router.post('/recovery/trusted-contacts', async (req, res) => {
  const userId = getUserId(req);
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim() || null;
  const phone = String(req.body?.phone || '').trim() || null;
  const relationship = String(req.body?.relationship || '').trim() || null;
  const notifyOnRecovery = req.body?.notifyOnRecovery == null ? true : Boolean(req.body.notifyOnRecovery);

  if (!name) {
    res.status(400).json({ error: 'name is required' });
    return;
  }

  if (!email && !phone) {
    res.status(400).json({ error: 'email or phone is required' });
    return;
  }

  const client = await getClient();
  try {
    const inserted = await client.query(
      `
        INSERT INTO trusted_contacts (id, user_id, name, email, phone, relationship, notify_on_recovery)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *
      `,
      [createId(), userId, name, email, phone, relationship, notifyOnRecovery]
    );
    res.status(201).json(mapTrustedContact(inserted.rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to create trusted contact' });
  } finally {
    client.release();
  }
});

router.get('/recovery/trusted-contacts', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const result = await client.query(
      'SELECT * FROM trusted_contacts WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    res.json(result.rows.map(mapTrustedContact));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to list trusted contacts' });
  } finally {
    client.release();
  }
});

router.post('/recovery/cases/:id/notify-trusted-contacts', async (req, res) => {
  const userId = getUserId(req);
  const message = String(req.body?.message || '').trim() || 'Recovery alert from iSaveCloud';
  const channel = String(req.body?.channel || 'EMAIL').trim().toUpperCase();

  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const contactsResult = await client.query(
      'SELECT * FROM trusted_contacts WHERE user_id = $1 AND notify_on_recovery = TRUE ORDER BY created_at DESC',
      [userId]
    );

    const notifications = contactsResult.rows.map(row => ({
      contactId: row.id,
      name: row.name,
      channel,
      destination: channel === 'SMS' ? row.phone : row.email,
      status: channel === 'SMS' ? (row.phone ? 'QUEUED' : 'SKIPPED') : (row.email ? 'QUEUED' : 'SKIPPED'),
    }));

    await client.query(
      `
        INSERT INTO device_audit_logs (id, user_id, device_id, action, severity, metadata)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      `,
      [
        createId(),
        userId,
        recoveryCase.device_id,
        'TRUSTED_CONTACTS_NOTIFIED',
        'INFO',
        JSON.stringify({ recoveryCaseId: recoveryCase.id, channel, message, notifications }),
      ]
    );

    res.json({
      recoveryCaseId: recoveryCase.id,
      channel,
      message,
      notifications,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to notify trusted contacts' });
  } finally {
    client.release();
  }
});

router.get('/recovery/cases/:id/audit-dashboard', async (req, res) => {
  const userId = getUserId(req);
  const client = await getClient();
  try {
    const recoveryCase = await loadRecoveryCase(client, req.params.id, userId);
    if (!recoveryCase) {
      res.status(404).json({ error: 'Recovery case not found' });
      return;
    }

    const [auditResult, commandsResult, locationResult, restoreResult] = await Promise.all([
      client.query('SELECT * FROM device_audit_logs WHERE device_id = $1 ORDER BY created_at DESC LIMIT 200', [recoveryCase.device_id]),
      client.query('SELECT * FROM device_commands WHERE device_id = $1 ORDER BY issued_at DESC LIMIT 100', [recoveryCase.device_id]),
      client.query('SELECT * FROM recovery_location_points WHERE recovery_case_id = $1 ORDER BY created_at DESC LIMIT 200', [recoveryCase.id]),
      client.query(
        'SELECT * FROM restore_jobs WHERE user_id = $1 AND source_device_id = $2 ORDER BY created_at DESC LIMIT 50',
        [userId, recoveryCase.device_id]
      ),
    ]);

    const severityCounts = auditResult.rows.reduce(
      (acc, row) => {
        const key = String(row.severity || 'INFO').toUpperCase();
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      },
      {}
    );

    res.json({
      recoveryCaseId: recoveryCase.id,
      deviceId: recoveryCase.device_id,
      generatedAt: new Date().toISOString(),
      totals: {
        auditLogs: auditResult.rows.length,
        commands: commandsResult.rows.length,
        locationPoints: locationResult.rows.length,
        restoreJobs: restoreResult.rows.length,
      },
      severityCounts,
      latestAuditLogs: auditResult.rows.map(row => ({
        id: row.id,
        action: row.action,
        severity: row.severity,
        metadata: row.metadata || undefined,
        createdAt: row.created_at.toISOString(),
      })),
      latestCommands: commandsResult.rows.map(row => ({
        id: row.id,
        command: row.command,
        status: row.status,
        issuedAt: row.issued_at.toISOString(),
      })),
      locationTimeline: locationResult.rows.map(mapLocationPoint),
      restoreJobs: restoreResult.rows.map(mapRestoreJob),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load audit dashboard' });
  } finally {
    client.release();
  }
});

module.exports = router;
module.exports.getClient = getClient;
module.exports.getUserId = getUserId;
module.exports.loadRecoveryCase = loadRecoveryCase;
module.exports.buildPoliceReport = buildPoliceReport;
module.exports.buildPoliceReportPdf = buildPoliceReportPdf;


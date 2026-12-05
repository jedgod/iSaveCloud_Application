const { Router } = require('express');
const crypto = require('crypto');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { pool } = require('../db');
const { resolveUserId } = require('../lib/request-user');
const { maskIdentifier } = require('../lib/identifier-mask');
const { requireAuth } = require('../middleware/auth');
const { checkDeviceRegistrationAllowed, lockUserForDeviceRegistration } = require('../lib/entitlements');
const { ensureOnce } = require('../lib/schema-once');
const {
  decryptIdentifier,
  decodeLegacyBase64,
  emptyToNull,
  encryptIdentifier,
  normalizeIdentifier,
  protectIdentifiers,
} = require('../lib/device-identifiers');
const {
  CONFLICT_RESPONSE,
  claimIdentifiers,
  ensureDeviceConflictSchema,
  recordOwnershipDispute,
} = require('../lib/device-conflicts');
const { REGISTRATION_SOURCES, validateRegistrationInput } = require('../lib/device-registration-input');
const { allowUpload } = require('../lib/upload-scan-guard');
const { getCurrentDeviceId, isBlockedSameDeviceCommand, isBlockedSamePhysicalDevice } = require('../lib/same-device');
const { mapCommand } = require('../lib/device-command');
const { publishUserEvent } = require('./events');
const { requestMdmDeviceLock } = require('./mdm-bridge');
const {
  ensureOwnershipDocumentSchema,
  insertVerificationEvent,
  persistIdentifierEvidence,
  persistOwnershipDocument,
  registrationStatusForEvidence,
} = require('../services/ownership-documents');

const {requireRecentAuthentication} = require('../lib/recent-auth');
const router = Router();
router.use(requireAuth);
// Finish single-flight schema work before a handler occupies a transaction connection.
// Otherwise a burst can fill the pool with handlers waiting for schema setup that itself needs a pool slot.
router.use(async (req, _res, next) => {
  try {
    await ensureCompatibility();
    if (req.method === 'POST' && req.path === '/devices/register-mobile') await ensureOwnershipDocumentSchema();
    next();
  } catch (error) {next(error);}
});

// Per-account limits on the endpoints that create records, run CPU-heavy file inspection, or write on every call.
// In memory per process, like the other limiters in this API; keyed by the authenticated user, not the IP.
function perUserLimit({ name, max, windowMs, match }) {
  const buckets = new Map();
  return (req, res, next) => {
    if (!match(req)) return next();
    const key = `${name}:${req.auth?.userId || req.ip || 'unknown'}`;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      if (buckets.size > 10000) {
        for (const [k, v] of buckets) if (now > v.resetAt) buckets.delete(k);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Too many requests. Try again shortly.', code: 'RATE_LIMITED' });
    }
    return next();
  };
}
const registrationLimit = Number(process.env.DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR || 10);
router.use(perUserLimit({
  name: 'device-registration', max: Math.max(1, registrationLimit), windowMs: 60 * 60_000,
  match: req => req.method === 'POST' && /\/devices(\/register-mobile)?\/?$/.test(req.path),
}));
router.use(perUserLimit({
  name: 'device-lookup', max: Number(process.env.DEVICE_LOOKUP_RATE_LIMIT_PER_MINUTE || 60), windowMs: 60_000,
  match: req => req.method === 'POST' && /\/devices\/lookup\/?$/.test(req.path),
}));
router.use(perUserLimit({
  name: 'device-heartbeat', max: Number(process.env.DEVICE_HEARTBEAT_RATE_LIMIT_PER_MINUTE || 12), windowMs: 60_000,
  match: req => req.method === 'POST' && /\/(device-agent|mobile\/location)\/(location-)?heartbeat\/?$/.test(req.path),
}));
const mobileProofDirectory = path.resolve(process.cwd(), 'storage', 'device-registration-proofs');
fs.mkdirSync(mobileProofDirectory, { recursive: true });
const mobileProofUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mobileProofDirectory),
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, callback) => callback(null, file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf'),
});

// In-memory pub/sub for SSE location updates
const locations = require('../services/location-records');
const registrationLocations = require('../services/registration-location');
const {safeImageReference} = require('../lib/image-reference');
// R8.4 IDRIMS: the model catalog (unrecognized-model reports) and the cleanup of owner photos when a device is removed.
const idrimsCatalog = require('../idrims/router');
const idrimsPhotos = require('../idrims/photo-policy');
const {deviceIdentity: idrimsIdentity} = require('../idrims/integration');
/** Once per successful registration, best effort, model metadata only (manufacturer, model, category), never a serial or IMEI. */
function recordCatalogReport(row) {
  const identity = idrimsIdentity(row);
  if (!identity) return;
  idrimsCatalog.recordUnrecognized(pool, {manufacturer: identity.manufacturer, model: identity.model, category: identity.category}).catch(error => console.warn(`[idrims] unrecognized-model report failed: ${String(error?.message || error).slice(0, 160)}`));
}
const { validateIdentifierQuality } = require('../lib/device-identifier-quality');
const locationEmitter = locations.emitter;
const { acquireStreamSlot, watchStreamSession } = require('../lib/stream-guard');

const DEVICE_TYPES = new Set(['PHONE', 'TABLET', 'LAPTOP', 'DESKTOP', 'OTHER']);
const COMMAND_TYPES = new Set([
  'SYNC_NOW',
  'LOCATE_DEVICE',
  'REMOTE_LOCATE',
  'REMOTE_LOCK',
  'LOCK_DEVICE',
  'PREVENT_WIPE',
  'ALLOW_WIPE',
  'GENERATE_REPORT',
  'GENERATE_RECOVERY_CASE',
  'ENABLE_MONITORING',
  'DISABLE_MONITORING',
  'LOST_MODE',
  'PLAY_ALARM',
  'REMOTE_WIPE',
  'BACKUP_DEVICE',
  'NOTIFY_CONTACTS',
  'REVOKE_DEVICE',
]);
const COMMAND_STATUSES = new Set(['QUEUED', 'SENT', 'ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED']);
const SECURITY_EVENT_TYPES = new Set([
  'SIM_CHANGED',
  'NETWORK_CHANGED',
  'TAMPER_DETECTED',
  'BATTERY_LOW',
  'LOCATION_UPDATED',
  'BACKUP_COMPLETED',
  'DEVICE_REGISTERED',
  'ROOT_DETECTED',
  'AGENT_DISABLED',
]);

function getUserId(req) {
  if (req.auth?.userId) {
    return String(req.auth.userId);
  }
  return resolveUserId(req);
}

function matchesVerificationCode(providedCode, expectedCode) {
  const provided = Buffer.from(String(providedCode || ''), 'utf8');
  const expected = Buffer.from(String(expectedCode || ''), 'utf8');
  return (
    provided.length > 0 &&
    provided.length === expected.length &&
    crypto.timingSafeEqual(provided, expected)
  );
}

function requireConfiguredVerificationCode(req, res, envName, providedCode) {
  const expectedCode = String(process.env[envName] || '').trim();
  if (!expectedCode) {
    res.status(503).json({ error: `${envName} is not configured` });
    return false;
  }
  if (!matchesVerificationCode(providedCode, expectedCode)) {
    res.status(403).json({ error: 'Invalid verification code' });
    return false;
  }
  return true;
}

function sendSameDeviceBlocked(res) {
  res.status(403).json({
    error: 'COMMAND_BLOCKED_SAME_DEVICE',
    message: 'Remote security commands cannot be executed against the same mobile device.',
  });
}

function createId() {
  return crypto.randomUUID();
}

function normalizeCatalogDevice(row) {
  if (!row) return null;
  return {
    id: row.id,
    deviceType: row.device_type,
    brand: row.brand,
    model: row.model,
    modelNumber: row.model_number || undefined,
    tacPrefix: row.tac_prefix || undefined,
    osFamily: row.os_family || undefined,
    imageUrl: row.image_url,
    createdAt: row.created_at ? row.created_at.toISOString() : undefined,
  };
}

// Current rows keep identifiers only encrypted. Rows written by older code may still have the plaintext column or a base64 "encrypted"
// value until the re-protection migration has run; either way the API only ever returns the masked form.
function legacyPlain(plainValue, protectedValue) {
  return emptyToNull(plainValue) || decryptIdentifier(protectedValue) || decodeLegacyBase64(protectedValue);
}

// What the phone itself reported when it registered (battery, storage, network). It is a SNAPSHOT: reportedAt says when, and nothing here is refreshed by the server.
// The app stores the battery as a fraction (0..1, expo-battery); a value above 1 is read as a percentage.
function telemetrySnapshot(metadata) {
  const num = (value) => (value === null || value === undefined || value === '' || typeof value === 'boolean' || !Number.isFinite(Number(value)) ? null : Number(value));
  const level = num(metadata.batteryLevel);
  const total = num(metadata.totalStorageBytes);
  const available = num(metadata.availableStorageBytes);
  const reported = metadata.detectedAt || metadata.registeredAt || null;
  return {
    reportedAt: reported && Number.isFinite(Date.parse(reported)) ? new Date(reported).toISOString() : null,
    batteryPercent: level === null || level < 0 ? null : Math.min(100, Math.round(level <= 1 ? level * 100 : level)),
    charging: typeof metadata.isCharging === 'boolean' ? metadata.isCharging : null,
    storageTotalBytes: total !== null && total > 0 ? total : null,
    storageAvailableBytes: available !== null && available >= 0 && (total === null || available <= total) ? available : null,
    networkType: metadata.networkType || null,
    apiLevel: num(metadata.apiLevel),
  };
}

// A device's own disk size/usage for lists and cards: the bytes the phone itself reported when it registered (decimal GB, one place), falling back to the stored columns only when
// the phone reported nothing. The stored columns hold registration defaults (0 used / 128 total), which are not measurements.
function deviceDisk(row, snapshot) {
  const gb = (bytes) => Math.round((bytes / 1e9) * 10) / 10;
  if (!snapshot.storageTotalBytes) return { storageUsedGb: row.storageUsedGb, storageTotalGb: row.storageTotalGb };
  return {
    storageTotalGb: gb(snapshot.storageTotalBytes),
    storageUsedGb: snapshot.storageAvailableBytes === null ? row.storageUsedGb : gb(snapshot.storageTotalBytes - snapshot.storageAvailableBytes),
  };
}

// Whether each identifier is on record, where it came from, and when. Values are only ever returned masked. "REGISTRATION" = given while registering; "OWNER_ENTRY" = added
// later by the owner from My Devices. An identifier that is not recorded is simply not recorded (the owner skipped it, or the phone could not supply it).
function identifierStates(row, metadata, snapshot) {
  const serial = legacyPlain(row.serialNumber, row.serial_number_encrypted) || decryptIdentifier(metadata.serialNumberEncrypted);
  const imei = legacyPlain(row.imei, row.imei_encrypted) || decryptIdentifier(metadata.imei1Encrypted);
  const imei2 = decryptIdentifier(metadata.imei2Encrypted) || decodeLegacyBase64(metadata.imei2Protected);
  const one = (key, value) => ({
    recorded: Boolean(value),
    masked: value ? maskIdentifier(value) : null,
    source: value ? (metadata.identifierSources && metadata.identifierSources[key]) || 'REGISTRATION' : null,
    enteredAt: value ? (metadata.identifierEnteredAt && metadata.identifierEnteredAt[key]) || null : null,
  });
  const platform = String(metadata.platform || row.os_family || '').toLowerCase();
  return {
    serial: one('serial', serial),
    imei: one('imei', imei),
    imei2: one('imei2', imei2),
    // Android 10+ does not let an ordinary app read the serial number or IMEI, so the phone cannot supply them itself.
    appCannotRead: platform.includes('android') && Number(snapshot.apiLevel || 0) >= 29,
  };
}

function mapDevice(row) {
  const metadata = row.registration_metadata || {};
  const snapshot = telemetrySnapshot(metadata);
  return {
    identifiers: identifierStates(row, metadata, snapshot),
    id: row.id,
    userId: row.userId,
    name: row.name,
    type: row.type,
    model: row.model || undefined,
    registrationSource: row.registration_source || undefined,
    brand: row.brand || undefined,
    modelNumber: row.model_number || undefined,
    serialNumber: maskIdentifier(legacyPlain(row.serialNumber, row.serial_number_encrypted)) || undefined,
    imei: maskIdentifier(legacyPlain(row.imei, row.imei_encrypted)) || undefined,
    osFamily: row.os_family || undefined,
    osVersion: row.os_version || undefined,
    storageCapacity: row.storage_capacity || undefined,
    color: row.color || undefined,
    snapshot,
    registrationMetadata: {
      registrationStatus: metadata.registrationStatus || 'DRAFT',
      ownershipScore: metadata.ownershipScore == null ? null : Number(metadata.ownershipScore),
      ownershipType: metadata.ownershipType || null,
      purchaseDate: metadata.purchaseDate || null,
      purchaseCountry: metadata.purchaseCountry || null,
      carrier: metadata.carrier || null,
      deviceColor: metadata.deviceColor || row.color || null,
      purchasedCapacity: metadata.purchasedCapacity || row.storage_capacity || null,
      serialNumberMasked: maskIdentifier(
        legacyPlain(row.serialNumber, row.serial_number_encrypted) || decryptIdentifier(metadata.serialNumberEncrypted),
      ),
      imei1Masked: maskIdentifier(legacyPlain(row.imei, row.imei_encrypted) || decryptIdentifier(metadata.imei1Encrypted)),
      imei2Masked: maskIdentifier(decryptIdentifier(metadata.imei2Encrypted) || decodeLegacyBase64(metadata.imei2Protected)),
      eidMasked: maskIdentifier(decryptIdentifier(metadata.eidEncrypted) || decodeLegacyBase64(metadata.eidProtected)),
      iccidMasked: maskIdentifier(decryptIdentifier(metadata.iccidEncrypted) || decodeLegacyBase64(metadata.iccidProtected)),
      ownershipVerifiedAt: metadata.ownershipVerifiedAt || null,
      registrationCertificateAvailable: Boolean(metadata.registrationCertificateAvailable),
    },
    secureDeviceId: `ISC-${String(row.id).replace(/-/g, '').slice(-8).toUpperCase()}`,
    // Only the app's own bundled illustrations are ever returned (older rows may hold external URLs); the picture itself comes from GET /devices/:id/image.
    deviceImageUrl: safeImageReference(row.device_image_url) || undefined,
    customImageUrl: safeImageReference(row.custom_image_url) || undefined,
    trustStatus: row.trust_status || undefined,
    capabilityReport: row.capability_report || undefined,
    status: row.status,
    ...deviceDisk(row, snapshot),
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : undefined,
    location: undefined,
    wipeProtectionEnabled: row.wipeProtectionEnabled,
    factoryResetProtectionEnabled: row.factoryResetProtectionEnabled,
    remoteLockEnabled: row.remoteLockEnabled,
    monitoringEnabled: row.monitoringEnabled,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapAuditLog(row) {
  return {
    id: row.id,
    deviceId: row.deviceId || undefined,
    commandId: row.commandId || undefined,
    action: row.action,
    severity: row.severity,
    metadata: row.metadata || undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapHeartbeat(row) {
  const gps = row.gps && typeof row.gps === 'object' ? row.gps : null;
  return {
    id: row.id,
    battery: row.battery ?? undefined,
    gps:
      !gps || (gps.lat == null && gps.lng == null)
        ? undefined
        : { lat: gps.lat ?? undefined, lng: gps.lng ?? undefined },
    rooted: row.rooted ?? undefined,
    charging: row.charging ?? undefined,
    network: row.network || undefined,
    deviceId: row.deviceId,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapLocation(row) {
  return {
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    lat: row.lat,
    lng: row.lng,
    address: row.address || undefined,
    accuracy: row.accuracy ?? undefined,
    battery: row.battery ?? undefined,
    networkType: row.networkType || undefined,
    source: row.source,
    recordedAt: row.recordedAt.toISOString(),
  };
}

function toRelativeTime(value) {
  if (!value) return 'No report';

  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  return `${days} day${days > 1 ? 's' : ''} ago`;
}

async function ensureLocateSchema(client) {
  await locations.ensureLocationSchema(client); // the device_locations definition now lives in the shared location service
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_locations (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      address TEXT,
      accuracy DOUBLE PRECISION,
      battery INTEGER,
      "networkType" TEXT,
      source TEXT NOT NULL DEFAULT 'DEVICE_AGENT',
      "recordedAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    ALTER TABLE device_locations
    ADD COLUMN IF NOT EXISTS city TEXT
  `);

  await client.query(`
    ALTER TABLE device_locations
    ADD COLUMN IF NOT EXISTS region TEXT
  `);

  await client.query(`
    ALTER TABLE device_locations
    ADD COLUMN IF NOT EXISTS country TEXT
  `);

  await client.query(`
    ALTER TABLE device_locations
    ADD COLUMN IF NOT EXISTS "markerColor" TEXT DEFAULT 'blue'
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_locations_device_time
      ON device_locations("deviceId", "recordedAt" DESC)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_locations_user_time
      ON device_locations("userId", "recordedAt" DESC)
  `);

  await client.query(`
    ALTER TABLE device_commands
    ADD COLUMN IF NOT EXISTS "userId" TEXT
  `);

  await client.query(`
    ALTER TABLE device_commands
    ADD COLUMN IF NOT EXISTS result JSONB
  `);
}

async function ensureDeviceSecurityEventSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_security_events (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      metadata JSONB,
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_security_events_device_time
      ON device_security_events("deviceId", "createdAt" DESC)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_security_events_user_time
      ON device_security_events("userId", "createdAt" DESC)
  `);
}

async function ensureDeviceStorageEventSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_storage_events (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      data_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL DEFAULT 0,
      metadata JSONB DEFAULT '{}',
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_storage_events_device_time
      ON device_storage_events("deviceId", "createdAt" DESC)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_storage_events_user_time
      ON device_storage_events("userId", "createdAt" DESC)
  `);
}

async function ensureMoreActionsSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ownership_proofs (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      "proofCode" TEXT NOT NULL UNIQUE,
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_ownership_proofs_user_device
      ON ownership_proofs("userId", "deviceId", "createdAt" DESC)
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS device_report_exports (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      format TEXT NOT NULL DEFAULT 'PDF',
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_device_report_exports_user_device
      ON device_report_exports("userId", "deviceId", "createdAt" DESC)
  `);
}

async function ensureLockSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS device_lock_policies (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
      "requirePin" BOOLEAN NOT NULL DEFAULT TRUE,
      "disableBiometricBypass" BOOLEAN NOT NULL DEFAULT FALSE,
      "recoveryMessage" TEXT,
      "callbackNumber" TEXT,
      "enableSirenAfterLock" BOOLEAN NOT NULL DEFAULT FALSE,
      "evidenceModeEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
      "disableUsbDebugging" BOOLEAN NOT NULL DEFAULT TRUE,
      "preventAgentLogout" BOOLEAN NOT NULL DEFAULT TRUE,
      "autoLockAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT NOW(),
      "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
}

// Runs once per process on its own connection (see lib/schema-once.js); the caller's transaction client is not used.
async function ensureCompatibility(_client) {
  return ensureOnce('devices-compat', async client => {
    await client.query('DROP TRIGGER IF EXISTS devices_set_updated_at ON devices');
    await client.query("ALTER TABLE devices ADD COLUMN IF NOT EXISTS registration_metadata JSONB NOT NULL DEFAULT '{}'::jsonb");
  });
}

async function loadDevice(client, deviceId, userId) {
  await ensureCompatibility(client);
  const result = await client.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId]);
  return result.rows[0] || null;
}

async function insertAuditLog(client, { userId, deviceId = null, commandId = null, action, severity = 'INFO', metadata = null }) {
  await client.query(
    `
      INSERT INTO device_audit_logs (id, "userId", "deviceId", "commandId", action, severity, metadata)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    `,
    [createId(), userId, deviceId, commandId, action, severity, metadata ? JSON.stringify(metadata) : null]
  );
}

async function enqueueDeviceCommand(client, { userId, deviceId, command, reason = null, payload = null }) {
  const result = await client.query(
    `
      INSERT INTO device_commands (id, "userId", "deviceId", command, status, reason, payload, "issuedAt")
      VALUES ($1, $2, $3, $4, 'QUEUED', $5, $6::jsonb, NOW())
      RETURNING *
    `,
    [createId(), userId, deviceId, command, reason, payload ? JSON.stringify(payload) : null]
  );

  return result.rows[0];
}

// Bind this authenticated app installation to an existing owner device when the registration was created elsewhere
// (for example, by USB discovery). The model tuple must identify exactly one unlinked device on the same account.
router.post('/devices/current-installation', async (req, res) => {
  const installationId = String(req.body?.installationId || '').trim();
  const brand = String(req.body?.brand || '').trim().slice(0, 64);
  const compactBrand = brand.toLowerCase().replace(/[^a-z0-9]/g, '');
  const brandKey = ['lg', 'lge', 'lgelectronics'].includes(compactBrand) ? 'lg'
    : compactBrand.startsWith('samsung') ? 'samsung'
      : compactBrand;
  const modelNumber = String(req.body?.modelNumber || '').trim().slice(0, 128);
  const normalizeModel = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const modelAliases = new Set([normalizeModel(modelNumber)]);
  // USB discovery names this specific LG model "LG LM-X320"; Android's
  // Build.MODEL / Expo modelName reports "LM-X320". Treat the exact pair as
  // equivalent while retaining the unique owner + OS + brand match below.
  if (brandKey === 'lg' && normalizeModel(modelNumber) === 'lmx320') modelAliases.add('lglm-x320');
  const osFamily = String(req.body?.osFamily || '').trim().toLowerCase();
  const fingerprint = String(req.body?.deviceFingerprint || '').trim().toLowerCase();
  if (!/^[a-f0-9-]{36}$/i.test(installationId) || !brand || !modelNumber || !['android', 'ios'].includes(osFamily)) {
    return res.status(400).json({error: 'A valid installation and device model are required.'});
  }
  if (fingerprint && !/^[a-f0-9]{64}$/.test(fingerprint)) {
    return res.status(400).json({error: 'Device fingerprint is invalid.'});
  }

  const userId = getUserId(req);
  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await client.query('BEGIN');
    const alreadyLinked = await client.query(
      `SELECT id FROM devices
        WHERE "userId" = $1 AND registration_metadata->>'installationId' = $2
        LIMIT 1 FOR UPDATE`,
      [userId, installationId],
    );
    if (alreadyLinked.rowCount) {
      await client.query('COMMIT');
      return res.json({deviceId: alreadyLinked.rows[0].id, linked: false});
    }

    const candidates = await client.query(
      `SELECT id FROM devices
        WHERE "userId" = $1
          AND lower(coalesce(os_family, '')) = $2
          AND (CASE
            WHEN regexp_replace(lower(coalesce(brand, '')), '[^a-z0-9]', '', 'g') IN ('lg', 'lge', 'lgelectronics') THEN 'lg'
            WHEN regexp_replace(lower(coalesce(brand, '')), '[^a-z0-9]', '', 'g') LIKE 'samsung%' THEN 'samsung'
            ELSE regexp_replace(lower(coalesce(brand, '')), '[^a-z0-9]', '', 'g')
          END) = $3
          AND regexp_replace(lower(coalesce(model_number, '')), '[^a-z0-9]', '', 'g') = ANY($4::text[])
          AND coalesce(registration_metadata->>'installationId', '') = ''
        ORDER BY "createdAt" DESC
        LIMIT 2 FOR UPDATE`,
      [userId, osFamily, brandKey, Array.from(modelAliases, normalizeModel)],
    );
    if (candidates.rowCount !== 1) {
      await client.query('ROLLBACK');
      return res.json({deviceId: null, linked: false, reason: candidates.rowCount > 1 ? 'AMBIGUOUS_DEVICE' : 'DEVICE_NOT_FOUND'});
    }

    const deviceId = candidates.rows[0].id;
    const metadataPatch = fingerprint ? {installationId, deviceFingerprint: fingerprint} : {installationId};
    await client.query(
      `UPDATE devices
          SET registration_metadata = COALESCE(registration_metadata, '{}'::jsonb) || $2::jsonb,
              "updatedAt" = NOW()
        WHERE id = $1 AND "userId" = $3`,
      [deviceId, JSON.stringify(metadataPatch), userId],
    );
    await insertAuditLog(client, {
      userId,
      deviceId,
      action: 'MOBILE_INSTALLATION_LINKED',
      metadata: {source: 'unique_owner_model_match'},
    });
    await client.query('COMMIT');
    return res.json({deviceId, linked: true});
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(500).json({error: 'Unable to link this app installation.'});
  } finally {
    client.release();
  }
});

router.get('/devices', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM devices WHERE "userId" = $1 ORDER BY "createdAt" DESC', [getUserId(req)]);
    res.json(result.rows.map(mapDevice));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load devices' });
  }
});

router.post('/devices/lookup', async (req, res) => {
  const deviceType = emptyToNull(req.body?.deviceType || req.body?.type);
  const brand = emptyToNull(req.body?.brand);
  const model = emptyToNull(req.body?.model);
  const modelNumber = emptyToNull(req.body?.modelNumber);
  const imei = emptyToNull(req.body?.imei);
  const osFamily = emptyToNull(req.body?.osFamily);
  const tacPrefix = imei ? imei.replace(/\D/g, '').slice(0, 8) : null;

  try {
    const result = await pool.query(
      `
        SELECT *
        FROM device_catalog
        WHERE
          ($1::text IS NOT NULL AND lower(model_number) = lower($1))
          OR ($2::text IS NOT NULL AND tac_prefix = $2)
          OR (
            $3::text IS NOT NULL
            AND $4::text IS NOT NULL
            AND lower(brand) = lower($3)
            AND lower(model) ILIKE lower($4)
          )
          OR (
            $5::text IS NOT NULL
            AND $6::text IS NOT NULL
            AND $4::text IS NOT NULL
            AND lower(device_type) = lower($5)
            AND lower(os_family) = lower($6)
            AND lower(model) ILIKE lower($4)
          )
        LIMIT 1
      `,
      [
        modelNumber,
        tacPrefix,
        brand,
        model ? `%${model}%` : null,
        deviceType,
        osFamily,
      ],
    );

    const device = normalizeCatalogDevice(result.rows[0]);
    if (!device) {
      return res.json({
        matched: false,
        imageUrl:
          /laptop|desktop|computer/i.test(deviceType || '')
            ? '/devices/generic-computer.svg'
            : '/devices/generic-phone.svg',
      });
    }

    res.json({
      matched: true,
      device,
      imageUrl: device.imageUrl,
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Unable to lookup device'});
  }
});

function claimsFor(protectedIds) {
  return [
    { type: 'IMEI', hash: protectedIds.imei1.hash },
    { type: 'IMEI', hash: protectedIds.imei2.hash },
    { type: 'SERIAL_NUMBER', hash: protectedIds.serial.hash },
    { type: 'EID', hash: protectedIds.eid.hash },
  ];
}

// Multer writes uploads to disk before any validation runs, so every exit path of the handler must remove them.
function cleanupUploadedFiles(req) {
  for (const fileList of Object.values(req.files || {})) {
    for (const file of fileList) {
      if (file.path && fs.existsSync(file.path)) {
        try { fs.unlinkSync(file.path); } catch { /* best effort */ }
      }
    }
  }
}

router.post('/devices', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const type = String(req.body?.type || '').trim().toUpperCase();
  const model = String(req.body?.model || '').trim() || null;
  const serialNumber = String(req.body?.serialNumber || '').trim() || null;
  const imei = String(req.body?.imei || '').trim() || null;
  const storageTotalGb = Number(req.body?.storageTotalGb || 128);
  const registrationSource = emptyToNull(req.body?.registrationSource) || 'manual';
  const registrationCode = String(req.body?.registrationCode || '').trim();
  const webEvidence = req.body?.registrationFlow === 'web-evidence-v1';
  if (webEvidence && !/^ISC-[A-Z0-9-]{8,64}$/.test(registrationCode)) return res.status(400).json({error: 'A registration request code is required.'});
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({name, type, model, serialNumber, imei, registrationSource})).digest('hex');
  const brand = emptyToNull(req.body?.brand);
  const modelNumber = emptyToNull(req.body?.modelNumber);
  const osFamily = emptyToNull(req.body?.osFamily);
  const osVersion = emptyToNull(req.body?.osVersion);
  const storageCapacity = emptyToNull(req.body?.storageCapacity);
  const color = emptyToNull(req.body?.color);
  const deviceImageUrl = safeImageReference(req.body?.deviceImageUrl); // external URLs are dropped, never stored
  const customImageUrl = safeImageReference(req.body?.customImageUrl);
  const isIosAutoManual = registrationSource === 'ios_auto_manual';
  const receiptUrl = emptyToNull(req.body?.receiptUrl);
  const ownershipConfirmed = req.body?.ownershipConfirmed === true;
  // Trust is assigned only by a verified server-side enrollment workflow.
  const trustStatus = 'pending';

  const inputError = validateRegistrationInput(req.body);
  if (inputError) {
    res.status(400).json({ error: inputError, code: 'VALIDATION_FAILED' });
    return;
  }

  if (!name) {
    res.status(400).json({ error: 'Device name is required' });
    return;
  }

  if (!DEVICE_TYPES.has(type)) {
    res.status(400).json({ error: 'Invalid device type' });
    return;
  }

  if (isIosAutoManual && !ownershipConfirmed) {
    res.status(400).json({ error: 'Device ownership confirmation is required' });
    return;
  }

  if (isIosAutoManual && !serialNumber && !imei && !receiptUrl) {
    res.status(400).json({ error: 'Provide a serial number, IMEI, or purchase receipt' });
    return;
  }

  if (imei && !/^\d{15}$/.test(imei)) {
    res.status(400).json({ error: 'IMEI must contain exactly 15 digits', code: 'IDENTIFIER_INVALID' });
    return;
  }
  // Identifiers that cannot be genuine (placeholders, wrong IMEI check digit) would collide across unrelated users or let one phone
  // register twice under invented values, so they are refused with a clear message instead of being claimed.
  const identifierError = validateIdentifierQuality({ imei, imei2: req.body?.imei2, serialNumber, eid: req.body?.eid });
  if (identifierError) {
    res.status(400).json({ error: identifierError, code: 'IDENTIFIER_INVALID' });
    return;
  }

  const userId = getUserId(req);
  // Identifiers are encrypted (versioned dedicated key) and looked up by keyed hash. The plaintext columns stay NULL.
  const protectedIds = protectIdentifiers({
    imei, imei2: req.body?.imei2, serialNumber, eid: req.body?.eid, iccid: req.body?.iccid, vendorIdentifier: req.body?.vendorIdentifier,
  });
  await ensureDeviceConflictSchema();

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await client.query('BEGIN');
    // Per-user advisory lock, then DB-authoritative entitlement lookup + count, then (below) the INSERT, all in
    // this one transaction. Token claims are never consulted for limits.
    await lockUserForDeviceRegistration(client, userId);
    if (registrationCode) {
      const replay = await client.query(`SELECT * FROM devices WHERE "userId"=$1 AND registration_metadata->>'registrationCode'=$2 LIMIT 1`, [userId, registrationCode]);
      if (replay.rows[0]) {
        if (replay.rows[0].registration_metadata.requestHash !== requestHash) {
          await client.query('ROLLBACK');
          return res.status(409).json({code: 'REGISTRATION_REQUEST_CHANGED', error: 'This request already created a device. Resume it or start a new registration.'});
        }
        await client.query('COMMIT');
        return res.json({...mapDevice(replay.rows[0]), replayed: true});
      }
    }
    const gate = await checkDeviceRegistrationAllowed(client, userId);
    if (!gate.allowed) {
      await client.query('ROLLBACK');
      res.status(gate.status).json(gate.body);
      return;
    }

    const created = await client.query(
      `
        INSERT INTO devices (
          id, "userId", name, type, model, "serialNumber", imei,
          "storageTotalGb", registration_source, brand, model_number,
          serial_number_encrypted, imei_encrypted, imei_hash, os_family,
          os_version, storage_capacity, color, device_image_url, custom_image_url,
          trust_status, registration_metadata, "updatedAt"
        )
        VALUES (
          $1, $2, $3, $4, $5, NULL, NULL,
          $6, $7, $8, $9,
          $10, $11, $12, $13,
          $14, $15, $16, $17, $18,
          $19, $20::jsonb, NOW()
        )
        RETURNING *
      `,
      [
        createId(),
        userId,
        name,
        type,
        model,
        Number.isFinite(storageTotalGb) ? storageTotalGb : 128,
        REGISTRATION_SOURCES.has(registrationSource) ? registrationSource : 'manual',
        brand,
        modelNumber,
        protectedIds.serial.encrypted,
        protectedIds.imei1.encrypted,
        protectedIds.imei1.hash,
        osFamily,
        osVersion,
        storageCapacity,
        color,
        deviceImageUrl,
        customImageUrl,
        trustStatus,
        JSON.stringify({
          registrationCode: registrationCode || null,
          requestHash,
          registrationStatus: 'PENDING_OWNERSHIP_VERIFICATION',
          platform: isIosAutoManual ? 'ios' : null,
          modelIdentifier: emptyToNull(req.body?.modelNumber),
          vendorIdentifierEncrypted: protectedIds.vendor.encrypted,
          installationId: emptyToNull(req.body?.installationId),
          appVersion: emptyToNull(req.body?.appVersion),
          buildNumber: emptyToNull(req.body?.buildNumber),
          language: emptyToNull(req.body?.language),
          region: emptyToNull(req.body?.region),
          timeZone: emptyToNull(req.body?.timeZone),
          deviceFingerprint: emptyToNull(req.body?.deviceFingerprint),
          detectedAt: emptyToNull(req.body?.detectedAt),
          serialNumberEncrypted: protectedIds.serial.encrypted,
          imei1Encrypted: protectedIds.imei1.encrypted,
          imei2Encrypted: protectedIds.imei2.encrypted,
          eidEncrypted: protectedIds.eid.encrypted,
          iccidEncrypted: protectedIds.iccid.encrypted,
          carrier: emptyToNull(req.body?.carrier),
          purchaseDate: emptyToNull(req.body?.purchaseDate),
          purchaseCountry: emptyToNull(req.body?.purchaseCountry),
          purchasedCapacity: emptyToNull(req.body?.purchasedCapacity),
          appleCare: emptyToNull(req.body?.appleCare),
          purchasePrice: emptyToNull(req.body?.purchasePrice),
          notes: emptyToNull(req.body?.notes),
          ownershipProof: {
            receiptUrl,
            invoiceUrl: emptyToNull(req.body?.invoiceUrl),
            warrantyCardUrl: emptyToNull(req.body?.warrantyCardUrl),
            devicePhotoUrl: emptyToNull(req.body?.devicePhotoUrl),
          },
          ownershipConfirmed,
          registeredAt: new Date().toISOString(),
        }),
      ]
    );

    if (webEvidence) await require('../services/registration-evidence').linkRegistrationEvidence(client, {userId, deviceId: created.rows[0].id, code: registrationCode, uploadIds: req.body.uploadIds});

    // One physical device, one account: claim its identifiers; a clash rolls the whole registration back.
    const claim = await claimIdentifiers(client, { userId, deviceId: created.rows[0].id, claims: claimsFor(protectedIds) });
    if (!claim.ok) {
      await client.query('ROLLBACK');
      if (claim.sameUser && claim.existingDeviceId) {
        res.status(409).json({ error: 'This device is already registered on your account', code: 'DEVICE_ALREADY_REGISTERED', deviceId: claim.existingDeviceId });
        return;
      }
      if (!claim.sameUser) {
        await recordOwnershipDispute(pool, { claimantUserId: userId, existingDeviceId: claim.existingDeviceId, identifierType: claim.identifierType, req, source: 'POST /devices' });
      }
      res.status(409).json(CONFLICT_RESPONSE);
      return;
    }

    await insertAuditLog(client, {
      userId,
      deviceId: created.rows[0].id,
      action: 'DEVICE_REGISTERED',
      metadata: { name, type, model, registrationSource, brand, modelNumber },
    });

    await client.query('COMMIT');
    recordCatalogReport(created.rows[0]);
    res.status(201).json(mapDevice(created.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(error.status || 500).json({ code: error.code, error: error.status ? error.message : 'Unable to register device' });
  } finally {
    client.release();
  }
});

async function registerMobileDevice(req, res) {
  let metadata;
  try {
    metadata = JSON.parse(String(req.body?.metadata || '{}'));
  } catch {
    res.status(400).json({ error: 'Registration metadata must be valid JSON' });
    return;
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    res.status(400).json({ error: 'Registration metadata must be a JSON object' });
    return;
  }

  const platform = String(metadata.platform || metadata.osFamily || '').toLowerCase();
  if (!platform.includes('ios') && !platform.includes('android')) {
    res.status(400).json({ error: 'Platform must be Android or iOS' });
    return;
  }
  if (metadata.ownershipConfirmed !== true) {
    res.status(400).json({ error: 'Device ownership confirmation is required' });
    return;
  }
  const inputError = validateRegistrationInput({ ...metadata, registrationSource: undefined });
  if (inputError) {
    res.status(400).json({ error: inputError, code: 'VALIDATION_FAILED' });
    return;
  }
  if (Array.isArray(metadata.ownershipDocuments) && metadata.ownershipDocuments.length > 10) {
    res.status(400).json({ error: 'Too many ownership documents', code: 'VALIDATION_FAILED' });
    return;
  }
  const mobileIdentifierError = validateIdentifierQuality({ imei: metadata.imei, imei2: metadata.imei2, serialNumber: metadata.serialNumber, eid: metadata.eid });
  if (mobileIdentifierError) {
    res.status(400).json({ error: mobileIdentifierError, code: 'IDENTIFIER_INVALID' });
    return;
  }

  const files = req.files || {};
  const firstFile = name => Array.isArray(files[name]) ? files[name][0] : null;
  const userId = getUserId(req);

  // Malware gate (same control as the other upload routes): infected -> 422, scanner failure -> 503 (fail closed). It runs before any
  // database work or storage write, and every uploaded file is scanned.
  for (const fileList of Object.values(files)) {
    for (const file of fileList) {
      let buffer;
      try {
        buffer = await fs.promises.readFile(file.path);
      } catch {
        res.status(400).json({ error: 'Uploaded file could not be read', code: 'VALIDATION_FAILED' });
        return;
      }
      const allowed = await allowUpload({ buffer, userId, req, res, pool, route: 'devices/register-mobile', mime: file.mimetype });
      if (!allowed) return;
    }
  }

  const proofPaths = {
    receipt: firstFile('receipt')?.path || null,
    invoice: firstFile('invoice')?.path || null,
    warranty: firstFile('warranty')?.path || null,
    devicePhoto: firstFile('devicePhoto')?.path || null,
    deviceBoxPhoto: firstFile('deviceBoxPhoto')?.path || null,
  };
  const hasIdentifierProof = [metadata.serialNumber, metadata.imei, metadata.imei2].some(value => emptyToNull(value));
  const hasDocumentProof = Boolean(proofPaths.receipt || proofPaths.invoice || proofPaths.warranty || proofPaths.deviceBoxPhoto);
  const hasProof = hasIdentifierProof || hasDocumentProof;
  const registrationStatus = registrationStatusForEvidence({hasEvidence: hasProof});
  const installationId = emptyToNull(metadata.installationId);
  const fingerprint = emptyToNull(metadata.deviceFingerprint);
  const deviceId = createId();
  const registeredAt = new Date().toISOString();
  const deviceType = String(metadata.deviceType || 'PHONE').toUpperCase();

  if (!DEVICE_TYPES.has(deviceType)) {
    res.status(400).json({ error: 'Invalid device type' });
    return;
  }

  const protectedIds = protectIdentifiers(metadata);
  const pushTokenEncrypted = encryptIdentifier(metadata.pushToken);
  await ensureDeviceConflictSchema();
  const writtenFiles = [];
  const persistProofFiles = async (target, targetId) => {
    const drafts = Array.isArray(metadata.ownershipDocuments) ? metadata.ownershipDocuments : [];
    const ownershipFiles = [
      {file: firstFile('receipt'), type: 'PURCHASE_RECEIPT'},
      {file: firstFile('invoice'), type: 'INVOICE'},
      {file: firstFile('warranty'), type: 'WARRANTY_CARD'},
      {file: firstFile('deviceBoxPhoto'), type: 'DEVICE_BOX'},
      {file: firstFile('devicePhoto'), type: 'DEVICE_PHOTO'},
    ].filter(item => item.file);
    for (const item of ownershipFiles) {
      const draft = drafts.find(value => value?.type === item.type);
      const bytes = await fs.promises.readFile(item.file.path);
      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      const existing = await target.query('SELECT "deviceId" FROM ownership_documents WHERE "userId"=$1 AND sha256=$2 LIMIT 1', [userId, hash]);
      if (existing.rows[0]?.deviceId === targetId) continue;
      await persistOwnershipDocument(target, {
        deviceId: targetId,
        document: {
          metadata: draft?.metadata || {},
          skipConfirmation: !draft,
          source: draft?.source || 'FILES',
          type: item.type,
        },
        file: item.file,
        userId,
        deviceIdentifiers: [metadata.serialNumber, metadata.imei, metadata.imei2],
        writtenFiles,
      });
    }

  };


  // A retry of a request whose response was lost (same installation, or same hardware identifiers on the same account) returns the
  // existing registration instead of an error or a second device slot.
  const replay = async existingId => {
    const existing = await pool.query('SELECT * FROM devices WHERE id = $1 AND "userId" = $2', [existingId, userId]);
    if (!existing.rowCount) return false;
    res.status(200).json({ ...mapDevice(existing.rows[0]), displayName: existing.rows[0].name, registrationStatus: existing.rows[0].registration_metadata?.registrationStatus || 'PENDING_OWNERSHIP_VERIFICATION', replayed: true });
    return true;
  };

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await client.query('BEGIN');
    await ensureOwnershipDocumentSchema(client);
    await lockUserForDeviceRegistration(client, userId); // serialise before the duplicate check and the limit check

    const duplicate = await client.query(
      `SELECT id FROM devices WHERE "userId" = $1 AND (
        ($2::text IS NOT NULL AND registration_metadata->>'installationId' = $2) OR
        ($3::text IS NOT NULL AND registration_metadata->>'deviceFingerprint' = $3)
      ) LIMIT 1`,
      [userId, installationId, fingerprint],
    );
    if (duplicate.rowCount > 0) {
      // Resume evidence on this installation without consuming a second device slot.
      if (hasDocumentProof) {
        await persistProofFiles(client, duplicate.rows[0].id);
        await client.query(`UPDATE devices SET registration_metadata=jsonb_set(COALESCE(registration_metadata,'{}'::jsonb),'{registrationStatus}',to_jsonb(CASE WHEN registration_metadata->>'registrationStatus'='VERIFIED' THEN 'VERIFIED'::text ELSE 'UNDER_REVIEW'::text END)) WHERE id=$1`, [duplicate.rows[0].id]);
        await insertAuditLog(client, {userId, deviceId: duplicate.rows[0].id, action: 'MOBILE_REGISTRATION_EVIDENCE_RESUMED', metadata: {}});
        await client.query('COMMIT');
      } else await client.query('ROLLBACK');
      if (await replay(duplicate.rows[0].id)) return;
      res.status(409).json({ error: 'This mobile installation is already registered', deviceId: duplicate.rows[0].id });
      return;
    }

    const gate = await checkDeviceRegistrationAllowed(client, userId);
    if (!gate.allowed) {
      await client.query('ROLLBACK');
      res.status(gate.status).json(gate.body);
      return;
    }

    const registrationMetadata = {
      platform: platform.includes('ios') ? 'ios' : 'android',
      manufacturer: emptyToNull(metadata.manufacturer),
      modelIdentifier: emptyToNull(metadata.modelNumber),
      apiLevel: Number.isFinite(Number(metadata.apiLevel)) && metadata.apiLevel != null ? Number(metadata.apiLevel) : null,
      vendorIdentifierEncrypted: protectedIds.vendor.encrypted,
      installationId,
      deviceFingerprint: fingerprint,
      appIdentifier: emptyToNull(metadata.appIdentifier),
      appVersion: emptyToNull(metadata.appVersion),
      buildNumber: emptyToNull(metadata.buildNumber),
      language: emptyToNull(metadata.language),
      region: emptyToNull(metadata.region),
      timeZone: emptyToNull(metadata.timeZone),
      batteryLevel: metadata.batteryLevel ?? null,
      batteryState: emptyToNull(metadata.batteryState),
      isCharging: metadata.isCharging ?? null,
      totalStorageBytes: metadata.totalStorageBytes ?? null,
      availableStorageBytes: metadata.availableStorageBytes ?? null,
      networkType: emptyToNull(metadata.networkType),
      isInternetConnected: metadata.isInternetConnected ?? null,
      notificationsEnabled: metadata.notificationsEnabled === true,
      pushTokenEncrypted,
      serialNumberEncrypted: protectedIds.serial.encrypted,
      imei1Encrypted: protectedIds.imei1.encrypted,
      imei2Encrypted: protectedIds.imei2.encrypted,
      eidEncrypted: protectedIds.eid.encrypted,
      iccidEncrypted: protectedIds.iccid.encrypted,
      carrier: emptyToNull(metadata.carrier),
      purchaseDate: emptyToNull(metadata.purchaseDate),
      purchaseCountry: emptyToNull(metadata.purchaseCountry),
      deviceColor: emptyToNull(metadata.color),
      purchasedCapacity: emptyToNull(metadata.purchasedCapacity),
      notes: emptyToNull(metadata.notes),
      ownershipDocumentCount: Array.isArray(metadata.ownershipDocuments) ? metadata.ownershipDocuments.length : 0,
      registrationStatus,
      ownershipScore: null,
      ownershipType: emptyToNull(metadata.ownershipType),
      ownershipVerifiedAt: null,
      registrationCertificateAvailable: false,
      ownershipConfirmed: true,
      detectedAt: emptyToNull(metadata.detectedAt),
      registeredAt,
    };

    const created = await client.query(
      `INSERT INTO devices (
        id, "userId", name, type, model, "serialNumber", imei, "storageTotalGb",
        registration_source, brand, model_number, serial_number_encrypted,
        imei_encrypted, imei_hash, os_family, os_version, storage_capacity,
        color, device_image_url, trust_status, registration_metadata, "updatedAt"
      ) VALUES (
        $1, $2, $3, $4, $5, NULL, NULL, $6,
        'mobile_auto_manual', $7, $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18::jsonb, NOW()
      ) RETURNING *`,
      [
        deviceId, userId, String(metadata.deviceName || 'My Device').trim(), deviceType,
        emptyToNull(metadata.model), Number.parseInt(metadata.purchasedCapacity || metadata.storageCapacity, 10) || 128,
        emptyToNull(metadata.brand), emptyToNull(metadata.modelNumber),
        protectedIds.serial.encrypted, protectedIds.imei1.encrypted,
        protectedIds.imei1.hash, emptyToNull(metadata.osFamily), emptyToNull(metadata.osVersion),
        emptyToNull(metadata.purchasedCapacity || metadata.storageCapacity), emptyToNull(metadata.color),
        safeImageReference(metadata.deviceImageUrl), 'pending_verification',
        JSON.stringify(registrationMetadata),
      ],
    );

    // One physical device, one account. Done before any file is written.
    const claim = await claimIdentifiers(client, { userId, deviceId, claims: claimsFor(protectedIds) });
    if (!claim.ok) {
      await client.query('ROLLBACK');
      if (claim.sameUser && claim.existingDeviceId && (await replay(claim.existingDeviceId))) return;
      if (!claim.sameUser) {
        await recordOwnershipDispute(pool, { claimantUserId: userId, existingDeviceId: claim.existingDeviceId, identifierType: claim.identifierType, req, source: 'POST /devices/register-mobile' });
      }
      res.status(409).json(CONFLICT_RESPONSE);
      return;
    }

    const ownershipDrafts = Array.isArray(metadata.ownershipDocuments) ? metadata.ownershipDocuments : [];
    await insertVerificationEvent(client, {
      deviceId,
      eventType: 'DEVICE_REGISTRATION_STARTED',
      userId,
    });
    await persistIdentifierEvidence(client, {
      deviceId,
      identifiers: {
        EID: metadata.eid,
        ICCID: metadata.iccid,
        IMEI_1: metadata.imei,
        IMEI_2: metadata.imei2,
        SERIAL_NUMBER: metadata.serialNumber,
      },
      userId,
    });
    await persistProofFiles(client, deviceId);

    await insertAuditLog(client, {
      userId,
      deviceId,
      action: 'MOBILE_DEVICE_REGISTERED',
      metadata: { platform: registrationMetadata.platform, registrationStatus, hasProof },
    });
    await client.query('COMMIT');
    publishUserEvent(userId, 'device.created', {deviceId});
    recordCatalogReport(created.rows[0]);
    res.status(201).json({
      ...mapDevice(created.rows[0]),
      uniqueDeviceId: `ISC-D-${new Date().toISOString().slice(0, 7).replace('-', '')}-${deviceId.replace(/-/g, '').slice(-6).toUpperCase()}`,
      displayName: created.rows[0].name,
      registrationStatus,
      registeredAt,
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Evidence files are written before the commit; when the transaction fails they must not stay behind as orphans.
    for (const written of writtenFiles) await fs.promises.unlink(written).catch(() => undefined);
    res.status(error.statusCode || 500).json({ error: error.message || 'Unable to register mobile device' });
  } finally {
    client.release();
  }
}

router.post(
  '/devices/register-mobile',
  mobileProofUpload.fields([
    { name: 'receipt', maxCount: 1 },
    { name: 'invoice', maxCount: 1 },
    { name: 'warranty', maxCount: 1 },
    { name: 'devicePhoto', maxCount: 1 },
    { name: 'deviceBoxPhoto', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      await registerMobileDevice(req, res);
    } finally {
      cleanupUploadedFiles(req);
    }
  },
);

// ---- Recording a serial number / IMEI after registration (the owner skipped them, or the phone could not read them) ----
const PLACEHOLDER_SERIAL = /^(0+|1+|X+|UNKNOWN|NONE|NULL|NA|NOTAVAILABLE|NOTPROVIDED|TOBEFILLEDBYOEM|DEFAULTSTRING|123456789|0123456789ABCDEF)$/;
function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}
/** Returns {value} (normalised) or {error}. */
function checkIdentifierInput(field, raw) {
  const value = normalizeIdentifier(raw);
  if (field === 'serialNumber') {
    if (value.length < 5 || value.length > 32 || PLACEHOLDER_SERIAL.test(value) || new Set(value).size < 3) return { error: 'Enter the serial number exactly as the device shows it (5 to 32 letters and digits).' };
    return { value };
  }
  if (!/^\d{15}$/.test(value)) return { error: 'An IMEI is 15 digits. Dial *#06# on the phone to see it.' };
  if (!luhnValid(value)) return { error: 'That IMEI does not pass its check digit. Re-check each digit.' };
  return { value };
}

// Owner only, recent MFA, and WRITE-ONCE: a recorded identifier is permanent here. Re-sending the same value is accepted (nothing changes); a different value is refused, because
// changing an identifier is an ownership question for support, not an edit. The same one-device-one-account check as registration applies.
router.patch('/devices/:deviceId/identifiers', requireRecentAuthentication, async (req, res) => {
  const userId = getUserId(req);
  const input = { serialNumber: emptyToNull(req.body?.serialNumber), imei: emptyToNull(req.body?.imei), imei2: emptyToNull(req.body?.imei2) };
  const provided = Object.entries(input).filter(([, value]) => value !== null);
  if (!provided.length) return res.status(400).json({ code: 'IDENTIFIER_REQUIRED', error: 'Enter a serial number or an IMEI.' });
  const checked = {};
  for (const [field, raw] of provided) {
    const result = checkIdentifierInput(field, raw);
    if (result.error) return res.status(400).json({ code: 'INVALID_IDENTIFIER', field, error: result.error });
    checked[field] = result.value;
  }
  if (checked.imei && checked.imei2 && checked.imei === checked.imei2) return res.status(400).json({ code: 'INVALID_IDENTIFIER', field: 'imei2', error: 'IMEI 2 must be different from IMEI 1.' });

  await ensureDeviceConflictSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Device not found' }); }
    await client.query('SELECT id FROM devices WHERE id = $1 FOR UPDATE', [device.id]);
    const metadata = device.registration_metadata || {};
    const current = {
      serialNumber: legacyPlain(device.serialNumber, device.serial_number_encrypted) || decryptIdentifier(metadata.serialNumberEncrypted),
      imei: legacyPlain(device.imei, device.imei_encrypted) || decryptIdentifier(metadata.imei1Encrypted),
      imei2: decryptIdentifier(metadata.imei2Encrypted) || decodeLegacyBase64(metadata.imei2Protected),
    };
    const changes = {};
    for (const [field, value] of Object.entries(checked)) {
      if (current[field]) {
        if (normalizeIdentifier(current[field]) !== value) {
          await client.query('ROLLBACK');
          return res.status(409).json({ code: 'IDENTIFIER_ALREADY_RECORDED', field, error: 'This identifier is already on record and cannot be changed here. Contact support if it is wrong.' });
        }
        continue; // same value again: nothing to do
      }
      changes[field] = value;
    }
    if (!Object.keys(changes).length) { await client.query('COMMIT'); return res.json({ ...mapDevice(device), unchanged: true }); }

    const protectedIds = protectIdentifiers({ imei: changes.imei, imei2: changes.imei2, serialNumber: changes.serialNumber });
    const claims = [
      changes.imei && { type: 'IMEI', hash: protectedIds.imei1.hash },
      changes.imei2 && { type: 'IMEI', hash: protectedIds.imei2.hash },
      changes.serialNumber && { type: 'SERIAL_NUMBER', hash: protectedIds.serial.hash },
    ].filter(Boolean);
    for (const claim of claims) {
      const result = await claimIdentifiers(client, { userId, deviceId: device.id, claims: [claim] });
      if (result.ok || (result.sameUser && result.existingDeviceId === device.id)) continue;
      await client.query('ROLLBACK');
      if (result.sameUser) return res.status(409).json({ code: 'IDENTIFIER_ON_OTHER_DEVICE', error: 'That identifier is already registered on another device in your account.', deviceId: result.existingDeviceId });
      await recordOwnershipDispute(pool, { claimantUserId: userId, existingDeviceId: result.existingDeviceId, identifierType: result.identifierType, req, source: 'PATCH /devices/:id/identifiers' });
      return res.status(409).json(CONFLICT_RESPONSE);
    }

    const now = new Date().toISOString();
    const sources = { ...(metadata.identifierSources || {}) };
    const entered = { ...(metadata.identifierEnteredAt || {}) };
    const nextMeta = {};
    if (changes.serialNumber) { nextMeta.serialNumberEncrypted = protectedIds.serial.encrypted; sources.serial = 'OWNER_ENTRY'; entered.serial = now; }
    if (changes.imei) { nextMeta.imei1Encrypted = protectedIds.imei1.encrypted; sources.imei = 'OWNER_ENTRY'; entered.imei = now; }
    if (changes.imei2) { nextMeta.imei2Encrypted = protectedIds.imei2.encrypted; sources.imei2 = 'OWNER_ENTRY'; entered.imei2 = now; }
    await client.query(
      `UPDATE devices SET
         serial_number_encrypted = COALESCE($2, serial_number_encrypted),
         imei_encrypted = COALESCE($3, imei_encrypted),
         imei_hash = COALESCE($4, imei_hash),
         registration_metadata = COALESCE(registration_metadata, '{}'::jsonb) || $5::jsonb,
         "updatedAt" = NOW()
       WHERE id = $1`,
      [device.id, changes.serialNumber ? protectedIds.serial.encrypted : null, changes.imei ? protectedIds.imei1.encrypted : null, changes.imei ? protectedIds.imei1.hash : null,
        JSON.stringify({ ...nextMeta, identifierSources: sources, identifierEnteredAt: entered })]);
    await persistIdentifierEvidence(client, {
      deviceId: device.id,
      identifiers: { SERIAL_NUMBER: changes.serialNumber, IMEI_1: changes.imei, IMEI_2: changes.imei2 },
      userId,
    });
    // The audit record names which identifiers were added, never their values.
    await insertAuditLog(client, { userId, deviceId: device.id, action: 'DEVICE_IDENTIFIERS_RECORDED', metadata: { fields: Object.keys(changes), source: 'OWNER_ENTRY' } });
    const updated = (await client.query('SELECT * FROM devices WHERE id = $1', [device.id])).rows[0];
    await client.query('COMMIT');
    res.json(mapDevice(updated));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(error.status || 500).json({ code: error.code, error: error.status ? error.message : 'Unable to record the identifiers' });
  } finally {
    client.release();
  }
});

router.patch('/devices/:deviceId/rename', async (req, res) => {
  const nextName = String(req.body?.name || '').trim();
  if (!nextName) {
    res.status(400).json({ error: 'Device name is required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query('UPDATE devices SET name = $1 WHERE id = $2 RETURNING *', [nextName, device.id]);
    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_RENAMED',
      metadata: { previousName: device.name, nextName },
    });

    await client.query('COMMIT');
    res.json(mapDevice(result.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to rename device' });
  } finally {
    client.release();
  }
});

router.patch('/devices/:deviceId/settings', async (req, res) => {
  const updates = {};
  for (const key of ['wipeProtectionEnabled', 'factoryResetProtectionEnabled', 'remoteLockEnabled', 'monitoringEnabled']) {
    if (['wipeProtectionEnabled', 'factoryResetProtectionEnabled'].includes(key) && req.body?.[key] === true) {
      return res.status(409).json({code: 'MANAGED_POLICY_REQUIRED', error: 'Reset protection requires verified managed-device policy installation.'});
    }
    if (typeof req.body?.[key] === 'boolean') {
      updates[key] = req.body[key];
    }
  }

  if (!Object.keys(updates).length) {
    res.status(400).json({ error: 'No settings changes provided' });
    return;
  }

  const columnMap = {
    wipeProtectionEnabled: '"wipeProtectionEnabled"',
    factoryResetProtectionEnabled: '"factoryResetProtectionEnabled"',
    remoteLockEnabled: '"remoteLockEnabled"',
    monitoringEnabled: '"monitoringEnabled"',
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const setSql = Object.keys(updates)
      .map((key, index) => `${columnMap[key]} = $${index + 1}`)
      .join(', ');
    const values = Object.keys(updates).map(key => updates[key]);
    const result = await client.query(`UPDATE devices SET ${setSql} WHERE id = $${values.length + 1} RETURNING *`, [
      ...values,
      device.id,
    ]);

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_SETTINGS_UPDATED',
      metadata: updates,
    });

    await client.query('COMMIT');
    res.json(mapDevice(result.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to update settings' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/lock', requireRecentAuthentication, async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLockSchema(client);
    await client.query('BEGIN');

    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    if (req.body?.autoLockAt || req.body?.triggerLostMode === true) {
      await client.query('ROLLBACK');
      return res.status(409).json({code:'MDM_ACTION_UNAVAILABLE', error:'Scheduled locks and combined Lost Mode requests are not supported by this endpoint. Use the Tenant MDM command center action directly.'});
    }

    const currentDeviceId = getCurrentDeviceId(req);
    if (await isBlockedSamePhysicalDevice(pool, { commandType: 'REMOTE_LOCK', currentDeviceId, targetDeviceId: device.id })) {
      await client.query('ROLLBACK');
      sendSameDeviceBlocked(res);
      return;
    }

    const policyResult = await client.query(
      `
        INSERT INTO device_lock_policies (
          id, "userId", "deviceId", "requirePin", "disableBiometricBypass", "recoveryMessage", "callbackNumber",
          "enableSirenAfterLock", "evidenceModeEnabled", "disableUsbDebugging", "preventAgentLogout", "autoLockAt", "updatedAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
        ON CONFLICT ("deviceId") DO UPDATE SET
          "requirePin" = EXCLUDED."requirePin",
          "disableBiometricBypass" = EXCLUDED."disableBiometricBypass",
          "recoveryMessage" = EXCLUDED."recoveryMessage",
          "callbackNumber" = EXCLUDED."callbackNumber",
          "enableSirenAfterLock" = EXCLUDED."enableSirenAfterLock",
          "evidenceModeEnabled" = EXCLUDED."evidenceModeEnabled",
          "disableUsbDebugging" = EXCLUDED."disableUsbDebugging",
          "preventAgentLogout" = EXCLUDED."preventAgentLogout",
          "autoLockAt" = EXCLUDED."autoLockAt",
          "updatedAt" = NOW()
        RETURNING *
      `,
      [
        createId(),
        device.userId,
        device.id,
        typeof req.body?.requirePin === 'boolean' ? req.body.requirePin : true,
        typeof req.body?.disableBiometricBypass === 'boolean' ? req.body.disableBiometricBypass : false,
        req.body?.recoveryMessage ? String(req.body.recoveryMessage) : null,
        req.body?.callbackNumber ? String(req.body.callbackNumber) : null,
        typeof req.body?.enableSirenAfterLock === 'boolean' ? req.body.enableSirenAfterLock : false,
        typeof req.body?.evidenceModeEnabled === 'boolean' ? req.body.evidenceModeEnabled : false,
        typeof req.body?.disableUsbDebugging === 'boolean' ? req.body.disableUsbDebugging : true,
        typeof req.body?.preventAgentLogout === 'boolean' ? req.body.preventAgentLogout : true,
        req.body?.autoLockAt ? new Date(req.body.autoLockAt) : null,
      ]
    );

    const mdm = await requestMdmDeviceLock({pool, req, userId: device.userId, legacyDeviceId: device.id});
    if (!mdm.managed || !mdm.queued) {
      await client.query('ROLLBACK');
      return res.status(mdm.managed ? 503 : 409).json({code: mdm.managed ? 'MDM_COMMAND_UNAVAILABLE' : 'MDM_ENROLLMENT_REQUIRED', error: mdm.managed ? 'Tenant MDM could not accept the device lock request.' : 'This device must be enrolled in Tenant MDM before it can be remotely locked.'});
    }

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: mdm.commandId,
      action: 'DEVICE_LOCK_QUEUED',
      severity: 'WARNING',
      metadata: { triggerLostMode: Boolean(req.body?.triggerLostMode), mdmCommandId: mdm.commandId },
    });

    await client.query('COMMIT');
    res.status(201).json({
      ok: true,
      command: {id: mdm.commandId, type: 'DeviceLock', status: mdm.status},
      policy: policyResult.rows[0],
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue lock command' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/lock-policy', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLockSchema(client);
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const policy = await client.query('SELECT * FROM device_lock_policies WHERE "deviceId" = $1', [device.id]);
    res.json(policy.rows[0] || null);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load lock policy' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/details', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureMoreActionsSchema(client);
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const [commands, backups] = await Promise.all([
      client.query('SELECT * FROM device_commands WHERE "deviceId" = $1 ORDER BY "issuedAt" DESC LIMIT 10', [device.id]),
      client.query('SELECT * FROM device_backups WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 10', [device.id]),
    ]);

    res.json({
      ...mapDevice(device),
      commands: commands.rows.map(mapCommand),
      backups: backups.rows,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load device details' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/diagnostics', async (req, res) => {
  const client = await pool.connect();
  try {
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const lastHeartbeat = await client.query(
      'SELECT * FROM device_heartbeats WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 1',
      [device.id]
    );

    res.json({
      batteryHealth: null, // nothing measures battery health yet; the screen says "Not reported" instead of inventing a value
      storageUsedGb: device.storageUsedGb,
      storageTotalGb: device.storageTotalGb,
      lastHeartbeat: lastHeartbeat.rows[0] ? mapHeartbeat(lastHeartbeat.rows[0]) : null,
      monitoringEnabled: device.monitoringEnabled,
      remoteLockEnabled: device.remoteLockEnabled,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load diagnostics' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/security-status', async (req, res) => {
  const client = await pool.connect();
  try {
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    res.json({
      lockEnabled: device.remoteLockEnabled,
      wipeProtection: device.wipeProtectionEnabled,
      frpEnabled: device.factoryResetProtectionEnabled,
      monitoringEnabled: device.monitoringEnabled,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load security status' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/activity-log', async (req, res) => {
  const client = await pool.connect();
  try {
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_audit_logs WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 100',
      [device.id]
    );
    res.json(result.rows.map(mapAuditLog));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load activity log' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/backup-now', requireRecentAuthentication, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const command = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command: 'SYNC_NOW',
      reason: 'Manual backup requested from More menu',
    });

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: command.id,
      action: 'DEVICE_BACKUP_NOW_QUEUED',
      metadata: { source: 'MORE_MENU' },
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, command: mapCommand(command) });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to start backup' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/transfer-backup', async (req, res) => {
  const targetDeviceId = String(req.body?.targetDeviceId || '').trim();
  if (!targetDeviceId) {
    res.status(400).json({ error: 'targetDeviceId is required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = getUserId(req);
    const source = await loadDevice(client, req.params.deviceId, userId);
    const target = await loadDevice(client, targetDeviceId, userId);
    if (!source || !target) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Source or target device not found' });
      return;
    }

    const command = await enqueueDeviceCommand(client, {
      userId,
      deviceId: source.id,
      command: 'GENERATE_REPORT',
      reason: `Transfer backup to ${target.id}`,
      payload: { targetDeviceId: target.id },
    });

    await insertAuditLog(client, {
      userId,
      deviceId: source.id,
      commandId: command.id,
      action: 'DEVICE_BACKUP_TRANSFER_QUEUED',
      metadata: { sourceDeviceId: source.id, targetDeviceId: target.id },
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, command: mapCommand(command) });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue backup transfer' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/play-siren', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const command = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command: 'ENABLE_MONITORING',
      reason: 'Play siren requested from More menu',
      payload: { mode: 'SIREN' },
    });

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: command.id,
      action: 'DEVICE_PLAY_SIREN_QUEUED',
      severity: 'WARNING',
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, command: mapCommand(command) });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue siren command' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/secure-freeze', requireRecentAuthentication,  async (req, res) => {
  return res.status(410).json({code:'MDM_ACTION_UNAVAILABLE', error:'Secure freeze has no equivalent action in Tenant MDM Command Center and is disabled.'});
  /* istanbul ignore next -- legacy direct command implementation retired */
  const reason = String(req.body?.reason || '').trim() || 'Secure freeze requested from More menu';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const command = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command: 'SECURE_FREEZE_DISABLED',
      reason,
      payload: { freeze: true },
    });

    // A queued request is not evidence that the device was locked.

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: command.id,
      action: 'DEVICE_SECURE_FREEZE_QUEUED',
      severity: 'WARNING',
      metadata: { reason },
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, command: mapCommand(command) });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue secure freeze' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/wipe', requireRecentAuthentication,  async (req, res) => {
  const verificationCode = String(req.body?.verificationCode || '').trim();
  if (!verificationCode) {
    res.status(400).json({ error: 'verificationCode is required' });
    return;
  }
  if (!requireConfiguredVerificationCode(req, res, 'DEVICE_WIPE_VERIFICATION_CODE', verificationCode)) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const command = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command: 'ALLOW_WIPE',
      reason: 'Remote wipe approved from More menu',
      payload: { verificationCode },
    });

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: command.id,
      action: 'DEVICE_WIPE_APPROVED',
      severity: 'CRITICAL',
      metadata: { verificationCodeProvided: true },
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, command: mapCommand(command) });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue wipe command' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/ownership-proof', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureMoreActionsSchema(client);
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const proofCode = `PROOF-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    await client.query(
      `
        INSERT INTO ownership_proofs (id, "userId", "deviceId", "proofCode", "createdAt")
        VALUES ($1, $2, $3, $4, NOW())
      `,
      [createId(), device.userId, device.id, proofCode]
    );

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_OWNERSHIP_PROOF_GENERATED',
      metadata: { proofCode },
    });

    await client.query('COMMIT');
    res.status(201).json({ proofCode });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to generate ownership proof' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/export-report', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureMoreActionsSchema(client);
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const audits = await client.query(
      'SELECT * FROM device_audit_logs WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 50',
      [device.id]
    );

    await client.query(
      `
        INSERT INTO device_report_exports (id, "userId", "deviceId", format, "createdAt")
        VALUES ($1, $2, $3, 'PDF', NOW())
      `,
      [createId(), device.userId, device.id]
    );

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_REPORT_EXPORTED',
      metadata: { format: 'PDF' },
    });

    await client.query('COMMIT');

    res.json({
      generatedAt: new Date().toISOString(),
      device: mapDevice(device),
      activity: audits.rows.map(mapAuditLog),
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to export report' });
  } finally {
    client.release();
  }
});

router.delete('/devices/:deviceId/remove', requireRecentAuthentication,  async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    if (await registrationLocations.hasHeldRegistration(client, device.id)) {
      await client.query('ROLLBACK');
      res.status(423).json({ code: 'LEGAL_HOLD', error: 'This device has a registration location under legal hold and cannot be removed until the hold is released.' });
      return;
    }
    await idrimsPhotos.cleanupDevicePhotos(client, device.id); // owner photos go with the device unless an open case/dispute holds them
    await client.query('DELETE FROM devices WHERE id = $1', [device.id]);
    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_REMOVED',
      severity: 'WARNING',
      metadata: { source: 'MORE_MENU' },
    });

    await client.query('COMMIT');
    res.json({ removed: true });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to remove device' });
  } finally {
    client.release();
  }
});

router.delete('/devices/:deviceId/delete-permanently', requireRecentAuthentication,  async (req, res) => {
  const verificationCode = String(req.body?.verificationCode || '').trim();
  if (!verificationCode) {
    res.status(400).json({ error: 'verificationCode is required' });
    return;
  }
  if (!requireConfiguredVerificationCode(req, res, 'DEVICE_DELETE_VERIFICATION_CODE', verificationCode)) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    if (await registrationLocations.hasHeldRegistration(client, device.id)) {
      await client.query('ROLLBACK');
      res.status(423).json({ code: 'LEGAL_HOLD', error: 'This device has a registration location under legal hold and cannot be removed until the hold is released.' });
      return;
    }
    await idrimsPhotos.cleanupDevicePhotos(client, device.id); // owner photos go with the device unless an open case/dispute holds them
    await client.query('DELETE FROM devices WHERE id = $1', [device.id]);
    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_DELETED_PERMANENTLY',
      severity: 'CRITICAL',
      metadata: { verificationCodeProvided: true },
    });

    await client.query('COMMIT');
    res.json({ deleted: true });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to permanently delete device' });
  } finally {
    client.release();
  }
});

router.delete('/devices/:deviceId', requireRecentAuthentication,  async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (await registrationLocations.hasHeldRegistration(client, req.params.deviceId)) {
      await client.query('ROLLBACK');
      res.status(423).json({ code: 'LEGAL_HOLD', error: 'This device has a registration location under legal hold and cannot be removed until the hold is released.' });
      return;
    }
    // Only the owner's own device: photo cleanup must never run for an id the caller does not own.
    const ownedForCleanup = await client.query('SELECT 1 FROM devices WHERE id = $1 AND "userId" = $2', [req.params.deviceId, getUserId(req)]);
    if (ownedForCleanup.rowCount) await idrimsPhotos.cleanupDevicePhotos(client, req.params.deviceId);
    const result = await client.query('DELETE FROM devices WHERE id = $1 AND "userId" = $2 RETURNING id', [
      req.params.deviceId,
      getUserId(req),
    ]);

    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to delete device' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/commands', async (req, res) => {
  try {
    const client = await pool.connect();
    try {
      const device = await loadDevice(client, req.params.deviceId, getUserId(req));
      if (!device) {
        res.status(404).json({ error: 'Device not found' });
        return;
      }

      const result = await client.query('SELECT * FROM device_commands WHERE "deviceId" = $1 ORDER BY "issuedAt" DESC', [device.id]);
      res.json(result.rows.map(mapCommand));
    } finally {
      client.release();
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load commands' });
  }
});

router.post('/devices/:deviceId/locate', requireRecentAuthentication, async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLocateSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const currentDeviceId = getCurrentDeviceId(req);
    if (isBlockedSameDeviceCommand({ commandType: 'LOCATE_DEVICE', currentDeviceId, targetDeviceId: device.id })) {
      await client.query('ROLLBACK');
      sendSameDeviceBlocked(res);
      return;
    }

    const accuracyMode = String(req.body?.accuracyMode || 'HIGH').toUpperCase();
    const reason = String(req.body?.reason || '').trim() || 'User requested fresh device location';

    const commandResult = await client.query(
      `
        INSERT INTO device_commands (id, "userId", "deviceId", command, status, reason, payload, "issuedAt")
        VALUES ($1, $2, $3, $4, 'QUEUED', $5, $6::jsonb, NOW())
        RETURNING *
      `,
      [
        createId(),
        userId,
        device.id,
        'LOCATE_DEVICE',
        reason,
        JSON.stringify({
          accuracyMode,
          requestedAt: new Date().toISOString(),
        }),
      ]
    );

    const lastLocationResult = await client.query(
      `
        SELECT *
        FROM device_locations
        WHERE "userId" = $1 AND "deviceId" = $2
        ORDER BY "recordedAt" DESC
        LIMIT 1
      `,
      [userId, device.id]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: device.id,
      commandId: commandResult.rows[0].id,
      action: 'DEVICE_LOCATE_QUEUED',
      metadata: { accuracyMode, reason },
    });

    await client.query('COMMIT');

    res.json({
      command: mapCommand(commandResult.rows[0]),
      lastLocation: lastLocationResult.rows[0] ? mapLocation(lastLocationResult.rows[0]) : null,
      message: 'Locate command queued. Device agent should fetch GPS/network location and report heartbeat.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to queue locate command' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/location', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLocateSchema(client);
    const userId = getUserId(req);
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      `
        SELECT *
        FROM device_locations
        WHERE "userId" = $1 AND "deviceId" = $2
        ORDER BY "recordedAt" DESC
        LIMIT 1
      `,
      [userId, device.id]
    );

    res.json(result.rows[0] ? mapLocation(result.rows[0]) : null);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load last known location' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/location/timeline', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLocateSchema(client);
    const userId = getUserId(req);
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      `
        SELECT *
        FROM device_locations
        WHERE "userId" = $1 AND "deviceId" = $2
        ORDER BY "recordedAt" DESC
        LIMIT 100
      `,
      [userId, device.id]
    );

    res.json(result.rows.map(mapLocation));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load location timeline' });
  } finally {
    client.release();
  }
});

router.get('/devices/last-known-locations', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureLocateSchema(client);

    const userId = getUserId(req);
    const result = await client.query(
      `
        SELECT
          d.id,
          d.name,
          d.type,
          d.status,
          l.lat,
          l.lng,
          l.address,
          l.city,
          l.region,
          l.country,
          l.accuracy,
          l.battery,
          l."networkType",
          l."markerColor",
          l.source,
          l.suspicious,
          l."recordedAt"
        FROM devices d
        LEFT JOIN LATERAL (
          SELECT *
          FROM device_locations
          WHERE "userId" = d."userId" AND "deviceId" = d.id
          ORDER BY "recordedAt" DESC
          LIMIT 1
        ) l ON true
        WHERE d."userId" = $1
        ORDER BY d.name ASC
      `,
      [userId],
    );

    const palette = ['green', 'blue', 'orange', 'purple', 'red'];
    const payload = result.rows.map((row, index) => ({
      deviceId: row.id,
      deviceName: row.name,
      deviceType: row.type,
      status: row.status,
      markerColor: row.markerColor || palette[index % palette.length],
      time: toRelativeTime(row.recordedAt),
      address: row.address || 'Location unavailable',
      lat: row.lat ?? undefined,
      lng: row.lng ?? undefined,
      accuracy: row.accuracy ?? undefined,
      battery: row.battery ?? undefined,
      networkType: row.networkType || undefined,
      recordedAt: row.recordedAt ? row.recordedAt.toISOString() : undefined,
      freshness: locations.classifyFreshness(row.recordedAt),
      source: row.source || undefined,
      suspicious: row.suspicious === true ? true : undefined,
    }));

    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load last known locations' });
  } finally {
    client.release();
  }
});

router.post('/devices/locations', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return;
  }
  // A manual entry is validated like every other report (it used to accept null coordinates and insert them).
  const checked = locations.validateLocationReport(req.body);
  if (!checked.ok) {
    res.status(400).json({ error: checked.error, code: checked.code });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureLocateSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const stored = await locations.recordLocation(client, { userId, deviceId, report: checked.report, source: 'PANEL', createId });
    const inserted = { rows: [stored.row] };

    await insertAuditLog(client, {
      userId,
      deviceId,
      action: stored.suspicious ? 'LOCATION_SUSPICIOUS_MOVEMENT' : 'DEVICE_LOCATION_MANUAL_UPSERT',
      severity: stored.suspicious ? 'WARNING' : 'INFO',
      metadata: {
        lat: inserted.rows[0].lat,
        lng: inserted.rows[0].lng,
        source: 'PANEL',
      },
    });

    await client.query('COMMIT');
    locations.publishLocation({ userId, deviceId, report: checked.report, stored });
    res.status(201).json(mapLocation(inserted.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to add location' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/location/export', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureLocateSchema(client);
    const userId = getUserId(req);
    const device = await loadDevice(client, req.params.deviceId, userId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      `
        SELECT *
        FROM device_locations
        WHERE "userId" = $1 AND "deviceId" = $2
        ORDER BY "recordedAt" DESC
        LIMIT 100
      `,
      [userId, device.id]
    );

    const payload = {
      exportedAt: new Date().toISOString(),
      deviceId: device.id,
      count: result.rows.length,
      timeline: result.rows.map(mapLocation),
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="device-location-timeline-${device.id}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to export location timeline' });
  } finally {
    client.release();
  }
});

router.post('/device-agent/location-heartbeat', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  const checked = locations.validateLocationReport(req.body);

  if (!deviceId) {
    res.status(400).json({ error: 'deviceId, lat, and lng are required' });
    return;
  }
  if (!checked.ok) {
    res.status(400).json({ error: checked.error, code: checked.code });
    return;
  }
  const { lat, lng } = checked.report;

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureLocateSchema(client);
    await client.query('BEGIN');

    // The device must belong to the signed-in account. (This used to look the device up by id alone, so any account could post
    // positions for someone else's device and have them show on the owner's maps.)
    const device = await loadDevice(client, deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const commandId = String(req.body?.commandId || '').trim();
    if (commandId) {
      const command = await client.query(
        `SELECT id FROM device_commands
          WHERE id = $1 AND "userId" = $2 AND "deviceId" = $3 AND command = 'LOCATE_DEVICE'
            AND status = ANY($4::text[])
          FOR UPDATE`,
        [commandId, device.userId, device.id, ['SENT', 'ACKNOWLEDGED', 'RUNNING']],
      );
      if (!command.rowCount) {
        await client.query('ROLLBACK');
        res.status(404).json({error: 'Active location command not found for this device.'});
        return;
      }
    }

    const stored = await locations.recordLocation(client, { userId: device.userId, deviceId, report: checked.report, source: 'DEVICE_AGENT', createId });
    const inserted = { rows: [stored.row] };

    await client.query(
      `
        UPDATE devices
        SET status = 'ONLINE',
            "lastSyncAt" = NOW()
        WHERE id = $1
      `,
      [deviceId]
    );

    if (commandId) {
      await client.query(
        `
          UPDATE device_commands
          SET status = 'COMPLETED',
              "completedAt" = NOW(),
              result = $2::jsonb
          WHERE id = $1 AND "userId" = $3 AND "deviceId" = $4 AND command = 'LOCATE_DEVICE'
        `,
        [
          commandId,
          JSON.stringify({
            lat,
            lng,
            address: req.body?.address ?? null,
            accuracy: typeof req.body?.accuracy === 'number' ? req.body.accuracy : null,
            battery: typeof req.body?.battery === 'number' ? req.body.battery : null,
            networkType: req.body?.networkType ?? null,
          }),
          device.userId,
          device.id,
        ]
      );
    }

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId,
      commandId: commandId || null,
      action: stored.suspicious ? 'LOCATION_SUSPICIOUS_MOVEMENT' : 'DEVICE_LOCATION_HEARTBEAT_RECEIVED',
      severity: stored.suspicious ? 'WARNING' : 'INFO',
      metadata: {
        lat,
        lng,
        accuracy: checked.report.accuracy,
        battery: checked.report.battery,
        clockSkew: checked.report.clockSkew || undefined,
        impliedSpeedKmh: stored.suspicious ? Math.round(stored.speedKmh) : undefined,
      },
    });

    await client.query('COMMIT');

    // An older (offline / out-of-order) report is stored but must not move live markers.
    locations.publishLocation({ userId: device.userId, deviceId, report: checked.report, stored });

    res.status(201).json({ ...mapLocation(inserted.rows[0]), suspicious: stored.suspicious || undefined });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to ingest location heartbeat' });
  } finally {
    client.release();
  }
});

async function queueProtectionCommand(req, res, { command, action, reason, payload = {} }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Device not found' });
    }

    const queued = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command,
      reason,
      payload: { source: 'PROTECTION_CENTER', ...payload },
    });
    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: queued.id,
      action,
      metadata: { source: 'PROTECTION_CENTER', ...payload },
    });
    await client.query('COMMIT');
    return res.status(202).json({ ok: true, command: mapCommand(queued) });
  } catch (error) {
    await client.query('ROLLBACK');
    return res.status(500).json({ error: error.message || 'Unable to queue protection command' });
  } finally {
    client.release();
  }
}

router.post('/devices/:deviceId/security-scan', (req, res) =>
  queueProtectionCommand(req, res, {
    command: 'SECURITY_SCAN',
    action: 'DEVICE_SECURITY_SCAN_QUEUED',
    reason: 'Security scan requested from Protection Center',
    payload: { scanMode: String(req.body?.scanMode || 'FULL').toUpperCase() },
  })
);

// ---- Device agent command queue -------------------------------------------------------------------------------------------
// The enrolled phone (signed in as the device owner) pulls the commands queued for it, runs them, and reports progress back.
// Commands it can run: a threat/integrity scan, and Lost Mode start/stop. Reports are only accepted from the command's owner,
// only for the command types below, and only along the forward-only status machine (terminal states are immutable).
const AGENT_PULL_COMMANDS = ['SECURITY_SCAN', 'LOST_MODE_ACTIVATE', 'LOST_MODE_STOP', 'BACKUP_NOW', 'LOCATE_DEVICE'];
const AGENT_PULL_MAX_AGE_MINUTES = 60;
const SCAN_STATUS_TRANSITIONS = {
  QUEUED: new Set(['SENT', 'ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED']),
  SENT: new Set(['ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED']),
  ACKNOWLEDGED: new Set(['RUNNING', 'COMPLETED', 'FAILED']),
  RUNNING: new Set(['COMPLETED', 'FAILED']),
};
const SCAN_SEVERITIES = new Set(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

// A scan result is device-supplied, so it is rebuilt from known fields with bounded sizes; threatsFound is derived here,
// never trusted from the device, and INFO items are informational checks rather than threats.
function normalizeScanEvidence(input) {
  const source = input && typeof input === 'object' ? input : {};
  const text = (value, max) => String(value == null ? '' : value).slice(0, max);
  const findings = (Array.isArray(source.findings) ? source.findings : []).slice(0, 50).map((item) => {
    const severity = String(item?.severity || 'INFO').toUpperCase();
    return {
      id: text(item?.id, 64),
      severity: SCAN_SEVERITIES.has(severity) ? severity : 'INFO',
      title: text(item?.title, 160),
      detail: text(item?.detail, 400),
    };
  });
  const checks = (Array.isArray(source.checks) ? source.checks : []).slice(0, 50).map((item) => ({
    id: text(item?.id, 64),
    title: text(item?.title, 160),
    passed: item?.passed === true,
  }));
  return {
    engine: text(source.engine || 'device-integrity-scan', 64),
    scanMode: text(source.scanMode, 16),
    scannedAt: text(source.scannedAt, 40),
    platform: text(source.platform, 16),
    checks,
    findings,
    packagesReviewed: Number.isFinite(Number(source.packagesReviewed)) ? Math.max(0, Math.trunc(Number(source.packagesReviewed))) : 0,
    threatsFound: findings.filter((item) => item.severity !== 'INFO').length,
  };
}

router.get('/device-agent/pending-commands', async (req, res) => {
  const deviceId = String(req.query?.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return;
  }
  // The connection is taken INSIDE the try: a database timeout here is a 500 for this request, not an unhandled rejection that takes the whole API down.
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    // Commands that were never picked up within the window are expired instead of being run late.
    await client.query(
      `UPDATE device_commands
          SET status = 'EXPIRED', "failedAt" = NOW(), "failureReason" = 'Not picked up by the device in time'
        WHERE "deviceId" = $1 AND "userId" = $2 AND command = ANY($3::text[]) AND status IN ('QUEUED', 'SENT')
          AND COALESCE("expiresAt", "issuedAt" + ($4 || ' minutes')::interval) <= NOW()`,
      [device.id, userId, AGENT_PULL_COMMANDS, String(AGENT_PULL_MAX_AGE_MINUTES)]
    );
    // A desktop backup request that expired with its command is no longer waiting: mark the backup and its job expired too.
    await client.query(
      `UPDATE device_backups b SET status = 'EXPIRED'::"BackupStatus", "updatedAt" = NOW()
         FROM device_commands c
        WHERE c.command = 'BACKUP_NOW' AND c.status = 'EXPIRED' AND c."deviceId" = $1 AND c."userId" = $2
          AND b.id = c.payload->'parameters'->>'backupId' AND b."userId" = $2 AND b.status = 'QUEUED'::"BackupStatus"`, [device.id, userId]);
    await client.query(
      `UPDATE backup_jobs j SET status = 'EXPIRED'::"BackupStatus"
         FROM device_commands c
        WHERE c.command = 'BACKUP_NOW' AND c.status = 'EXPIRED' AND c."deviceId" = $1 AND c."userId" = $2
          AND j.id = c.payload->'parameters'->>'jobId' AND j."userId" = $2 AND j.status = 'QUEUED'::"BackupStatus"`, [device.id, userId]);
    const pending = await client.query(
      `UPDATE device_commands
          SET status = 'SENT', "sentAt" = COALESCE("sentAt", NOW())
        WHERE id IN (
          SELECT id FROM device_commands
           WHERE "deviceId" = $1 AND "userId" = $2 AND command = ANY($3::text[]) AND status IN ('QUEUED', 'SENT')
           ORDER BY "issuedAt" ASC LIMIT 10)
        RETURNING *`,
      [device.id, userId, AGENT_PULL_COMMANDS]
    );
    await client.query('COMMIT');
    // UPDATE ... RETURNING does not guarantee row order; the device must run commands oldest first.
    const ordered = pending.rows.slice().sort((x, y) => new Date(x.issuedAt) - new Date(y.issuedAt));
    res.json({ commands: ordered.map(mapCommand) });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: error.message || 'Unable to load pending device commands' });
  } finally {
    client?.release();
  }
});

// The phone registers its Firebase token so the API can wake it (data-only "check in" push). One current token per device.
router.put('/device-agent/push-token', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  const token = String(req.body?.token || '').trim();
  if (!deviceId || token.length < 20 || token.length > 4096) return res.status(400).json({ error: 'deviceId and a valid token are required' });
  try {
    const userId = getUserId(req);
    const owned = await pool.query('SELECT id FROM devices WHERE id = $1 AND "userId" = $2', [deviceId, userId]);
    if (!owned.rows[0]) return res.status(404).json({ error: 'Device not found' });
    await require('../services/push-fcm').registerToken({ userId, deviceId, token, platform: String(req.body?.platform || 'android') });
    res.json({ registered: true, pushEnabled: require('../services/push-fcm').enabled() });
  } catch (error) {
    res.status(500).json({ error: 'Unable to register the push token' });
  }
});

// The phone reports progress of a desktop-requested backup it is running (BACKUP_NOW). COMPLETED is not accepted here: a backup is complete only when its encrypted upload commits.
router.post('/device-agent/backup-status', async (req, res) => {
  const commandId = String(req.body?.commandId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();
  const reason = String(req.body?.reason || '').trim().slice(0, 300) || null;
  const progress = Math.max(0, Math.min(100, Math.round(Number(req.body?.progress ?? 0)) || 0));
  if (!commandId) return res.status(400).json({ error: 'commandId is required' });
  if (!['ACKNOWLEDGED', 'RUNNING', 'FAILED', 'NO_CHANGES'].includes(status)) return res.status(400).json({ error: 'status must be ACKNOWLEDGED, RUNNING, FAILED or NO_CHANGES' });

  // The connection is taken INSIDE the try: a database timeout here is a 500 for this request, not an unhandled rejection that takes the whole API down.
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const userId = getUserId(req);
    const existing = await client.query(`SELECT * FROM device_commands WHERE id = $1 AND "userId" = $2 AND command = 'BACKUP_NOW' FOR UPDATE`, [commandId, userId]);
    const command = existing.rows[0];
    if (!command) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Command not found' }); }
    if (!['QUEUED', 'SENT', 'ACKNOWLEDGED', 'RUNNING'].includes(String(command.status).toUpperCase())) {
      await client.query('ROLLBACK');
      return res.status(409).json({ code: 'COMMAND_NOT_ACTIVE', error: `This backup request is ${String(command.status).toLowerCase()}.` });
    }
    const parameters = (command.payload && command.payload.parameters) || {};
    const backupId = String(parameters.backupId || ''); const jobId = String(parameters.jobId || '');
    if (status === 'NO_CHANGES') {
      // A scheduled run that found nothing new in the chosen folders: there is nothing to keep, so the empty request is removed instead of cluttering the list with a failed snapshot.
      const queued = await client.query(`SELECT metadata FROM device_backups WHERE id = $1 AND "userId" = $2 AND status IN ('QUEUED'::"BackupStatus", 'RUNNING'::"BackupStatus") FOR UPDATE`, [backupId, userId]);
      if (!queued.rows[0]?.metadata?.scheduled) { await client.query('ROLLBACK'); return res.status(409).json({ code: 'NO_CHANGES_NOT_ALLOWED', error: 'Only a scheduled backup can finish with no changes.' }); }
      const reservationId = queued.rows[0].metadata.reservationId;
      if (jobId) await client.query(`DELETE FROM backup_jobs WHERE id = $1 AND "userId" = $2`, [jobId, userId]);
      await client.query(`DELETE FROM device_backups WHERE id = $1 AND "userId" = $2`, [backupId, userId]);
      await client.query(`UPDATE device_commands SET status = 'COMPLETED', "completedAt" = NOW(), result = $2::jsonb WHERE id = $1`, [commandId, JSON.stringify({ noChanges: true })]);
      await client.query(`UPDATE backup_policies SET last_result = 'NO_CHANGES', last_backup_id = NULL WHERE user_id = $1 AND device_id = $2 AND last_backup_id = $3`, [userId, command.deviceId, backupId]).catch(() => undefined);
      if (reservationId) await require('../services/backup-quota').release(reservationId, userId).catch(() => undefined);
    } else if (status === 'FAILED') {
      await client.query(`UPDATE device_commands SET status = 'FAILED', "failedAt" = NOW(), "failureReason" = $2 WHERE id = $1`, [commandId, reason || 'The backup failed on the device']);
      const failed = await client.query(
        `UPDATE device_backups SET status = 'FAILED'::"BackupStatus", "failedAt" = NOW(), "failureReason" = $3, "updatedAt" = NOW()
          WHERE id = $1 AND "userId" = $2 AND status IN ('QUEUED'::"BackupStatus", 'RUNNING'::"BackupStatus") RETURNING metadata`, [backupId, userId, reason || 'The backup failed on the device']);
      if (jobId) await client.query(`UPDATE backup_jobs SET status = 'FAILED'::"BackupStatus", "failureReason" = $2 WHERE id = $1 AND "userId" = $3`, [jobId, reason || 'The backup failed on the device', userId]);
      const reservationId = failed.rows[0]?.metadata?.reservationId;
      if (reservationId) await require('../services/backup-quota').release(reservationId, userId).catch(() => undefined); // the space held for it is given back
    } else {
      await client.query(`UPDATE device_commands SET status = $2, "acknowledgedAt" = COALESCE("acknowledgedAt", NOW()) WHERE id = $1`, [commandId, status]);
      if (status === 'RUNNING' && jobId) {
        await client.query(`UPDATE backup_jobs SET status = 'RUNNING'::"BackupStatus", progress = GREATEST(progress, $2), "startedAt" = COALESCE("startedAt", NOW()) WHERE id = $1 AND "userId" = $3`, [jobId, progress, userId]);
      }
    }
    await insertAuditLog(client, { userId, deviceId: command.deviceId, commandId, action: 'DEVICE_BACKUP_COMMAND_STATUS', severity: status === 'FAILED' ? 'WARNING' : 'INFO', metadata: { status, backupId } });
    await client.query('COMMIT');
    res.json({ commandId, status });
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'Unable to record the backup status' });
  } finally {
    client?.release();
  }
});

router.post('/device-agent/security-scan-status', async (req, res) => {
  const commandId = String(req.body?.commandId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();
  if (!commandId) {
    res.status(400).json({ error: 'commandId is required' });
    return;
  }
  if (!['ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED'].includes(status)) {
    res.status(400).json({ error: 'status must be ACKNOWLEDGED, RUNNING, COMPLETED, or FAILED' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = getUserId(req);
    const existing = await client.query(
      `SELECT * FROM device_commands WHERE id = $1 AND "userId" = $2 AND command = 'SECURITY_SCAN' FOR UPDATE`,
      [commandId, userId]
    );
    if (existing.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Command not found' });
      return;
    }
    const current = String(existing.rows[0].status || '').toUpperCase();
    if (current === status) {
      await client.query('ROLLBACK');
      res.json(mapCommand(existing.rows[0]));
      return;
    }
    if (!SCAN_STATUS_TRANSITIONS[current] || !SCAN_STATUS_TRANSITIONS[current].has(status)) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Invalid command status transition', code: 'INVALID_COMMAND_TRANSITION', from: current, to: status });
      return;
    }

    const failureReason = status === 'FAILED' ? String(req.body?.failureReason || 'Scan failed on the device').slice(0, 300) : null;
    const result = status === 'COMPLETED' ? { success: true, evidence: normalizeScanEvidence(req.body?.result?.evidence) } : null;
    const updated = await client.query(
      `UPDATE device_commands
          SET status = $1,
              result = COALESCE($2::jsonb, result),
              "failureReason" = $3,
              "acknowledgedAt" = CASE WHEN $1 IN ('ACKNOWLEDGED', 'RUNNING') AND "acknowledgedAt" IS NULL THEN NOW() ELSE "acknowledgedAt" END,
              "completedAt" = CASE WHEN $1 = 'COMPLETED' THEN NOW() ELSE "completedAt" END,
              "failedAt" = CASE WHEN $1 = 'FAILED' THEN NOW() ELSE "failedAt" END
        WHERE id = $4
        RETURNING *`,
      [status, result ? JSON.stringify(result) : null, failureReason, commandId]
    );
    if (status === 'COMPLETED' || status === 'FAILED') {
      await insertAuditLog(client, {
        userId,
        deviceId: updated.rows[0].deviceId,
        commandId,
        action: status === 'COMPLETED' ? 'DEVICE_SECURITY_SCAN_COMPLETED' : 'DEVICE_SECURITY_SCAN_FAILED',
        severity: status === 'FAILED' || (result && result.evidence.threatsFound > 0) ? 'WARNING' : 'INFO',
        metadata: { threatsFound: result ? result.evidence.threatsFound : null, failureReason },
      });
    }
    await client.query('COMMIT');
    res.json(mapCommand(updated.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: error.message || 'Unable to update security scan status' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/update-os', (req, res) =>
  queueProtectionCommand(req, res, {
    command: 'UPDATE_OS',
    action: 'DEVICE_OS_UPDATE_QUEUED',
    reason: 'Operating-system update requested from Protection Center',
    payload: { installMode: String(req.body?.installMode || 'WHEN_READY').toUpperCase() },
  })
);

router.post('/mobile/location/heartbeat', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  const checked = locations.validateLocationReport(req.body);

  if (!deviceId) {
    res.status(400).json({ error: 'deviceId, latitude, and longitude are required' });
    return;
  }
  if (!checked.ok) {
    res.status(400).json({ error: checked.error, code: checked.code });
    return;
  }
  const { lat, lng } = checked.report;

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureLocateSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const stored = await locations.recordLocation(client, { userId, deviceId: device.id, report: checked.report, source: 'MOBILE_REALTIME', createId });
    const inserted = { rows: [stored.row] };

    await client.query(
      `
        UPDATE devices
        SET status = 'ONLINE',
            "lastSyncAt" = NOW()
        WHERE id = $1
      `,
      [device.id]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: device.id,
      action: stored.suspicious ? 'LOCATION_SUSPICIOUS_MOVEMENT' : 'MOBILE_LOCATION_HEARTBEAT_RECEIVED',
      severity: stored.suspicious ? 'WARNING' : 'INFO',
      metadata: {
        lat,
        lng,
        accuracy: checked.report.accuracy,
        clockSkew: checked.report.clockSkew || undefined,
        impliedSpeedKmh: stored.suspicious ? Math.round(stored.speedKmh) : undefined,
      },
    });

    await client.query('COMMIT');

    locations.publishLocation({ userId, deviceId: device.id, report: checked.report, stored });

    res.status(201).json({
      ok: true,
      location: mapLocation(inserted.rows[0]),
      suspicious: stored.suspicious || undefined,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to ingest mobile location heartbeat' });
  } finally {
    client.release();
  }
});

router.post('/device-agent/sim-change', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureDeviceSecurityEventSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const metadata = {
      oldSim: req.body?.oldSim ?? null,
      newSim: req.body?.newSim ?? null,
      carrier: req.body?.carrier ?? null,
      phoneNumber: req.body?.phoneNumber ?? null,
      detectedAt: new Date().toISOString(),
    };

    const inserted = await client.query(
      `
        INSERT INTO device_security_events (
          id,
          "userId",
          "deviceId",
          event_type,
          severity,
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, 'SIM_CHANGED', 'HIGH', $4::jsonb, NOW())
        RETURNING *
      `,
      [createId(), userId, device.id, JSON.stringify(metadata)]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: device.id,
      action: 'DEVICE_SIM_CHANGED',
      severity: 'HIGH',
      metadata,
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, event: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to record SIM change event' });
  } finally {
    client.release();
  }
});

router.post('/device-agent/security-event', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  const eventType = String(req.body?.eventType || '').trim().toUpperCase();
  if (!deviceId || !SECURITY_EVENT_TYPES.has(eventType)) {
    res.status(400).json({ error: 'deviceId and a valid eventType are required' });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureDeviceSecurityEventSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const severity = eventType === 'NETWORK_CHANGED' ? 'INFO' : 'HIGH';
    const metadata = {
      ...(req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {}),
      detectedAt: new Date().toISOString(),
    };

    const inserted = await client.query(
      `
        INSERT INTO device_security_events (
          id,
          "userId",
          "deviceId",
          event_type,
          severity,
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
        RETURNING *
      `,
      [createId(), userId, device.id, eventType, severity, JSON.stringify(metadata)]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: device.id,
      action: `DEVICE_${eventType}`,
      severity,
      metadata,
    });

    await client.query('COMMIT');
    res.status(201).json({ ok: true, event: inserted.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to record device security event' });
  } finally {
    client.release();
  }
});

router.post('/mobile/devices/:deviceId/store-data', async (req, res) => {
  const currentDeviceId = getCurrentDeviceId(req);
  const deviceId = String(req.params.deviceId || '').trim();

  if (!currentDeviceId || currentDeviceId !== deviceId) {
    res.status(403).json({
      error: 'INVALID_SOURCE_DEVICE',
      message: 'A mobile device can only upload its own local data here.',
    });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureDeviceSecurityEventSchema(client);
    await ensureDeviceStorageEventSchema(client);
    await client.query('BEGIN');

    const userId = getUserId(req);
    const device = await loadDevice(client, deviceId, userId);
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const dataType = String(req.body?.dataType || 'MOBILE_STATUS_SNAPSHOT').trim().toUpperCase();
    const sizeBytes = Number.isFinite(Number(req.body?.sizeBytes)) ? Math.max(0, Number(req.body.sizeBytes)) : 0;
    const metadata = req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {};

    const storageEvent = await client.query(
      `
        INSERT INTO device_storage_events (
          id,
          "userId",
          "deviceId",
          data_type,
          size_bytes,
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
        RETURNING *
      `,
      [createId(), userId, device.id, dataType, sizeBytes, JSON.stringify(metadata)]
    );

    const securityMetadata = {
      dataType,
      sizeBytes,
      source: metadata.source || 'iSaveCloud Mobile',
      detectedAt: new Date().toISOString(),
    };

    await client.query(
      `
        INSERT INTO device_security_events (
          id,
          "userId",
          "deviceId",
          event_type,
          severity,
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, 'BACKUP_COMPLETED', 'INFO', $4::jsonb, NOW())
      `,
      [createId(), userId, device.id, JSON.stringify(securityMetadata)]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: device.id,
      action: 'DEVICE_DATA_STORED',
      severity: 'INFO',
      metadata: securityMetadata,
    });

    await client.query('COMMIT');
    res.status(201).json({
      ok: true,
      storageEvent: storageEvent.rows[0],
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to store mobile device data' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/commands', async (req, res) => {
  return res.status(410).json({code:'MDM_COMMAND_REQUIRED', error:'Device lock and Lost Mode actions must be submitted through Tenant MDM Command Center at /api/mdm/commands.'});
  /* istanbul ignore next -- retained temporarily for migration reference */
  const commandType = String(req.body?.commandType || req.body?.command || '').trim().toUpperCase();
  const reason = String(req.body?.reason || '').trim() || null;

  if (!COMMAND_TYPES.has(commandType)) {
    res.status(400).json({ error: 'Invalid command' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const currentDeviceId = getCurrentDeviceId(req);
    if (isBlockedSameDeviceCommand({ commandType, currentDeviceId, targetDeviceId: device.id })) {
      await client.query('ROLLBACK');
      sendSameDeviceBlocked(res);
      return;
    }

    const commandId = createId();
    const issued = await client.query(
      `
        INSERT INTO device_commands (id, "userId", "deviceId", command, status, reason, payload, "sentAt")
        VALUES ($1, $2, $3, $4, 'SENT', $5, $6::jsonb, NOW())
        RETURNING *
      `,
      [commandId, device.userId, device.id, commandType, reason, JSON.stringify(req.body?.payload || {})]
    );

    if (commandType === 'ENABLE_MONITORING') {
      await client.query(`UPDATE devices SET "monitoringEnabled" = TRUE WHERE id = $1`, [device.id]);
    }
    if (commandType === 'DISABLE_MONITORING') {
      await client.query(`UPDATE devices SET "monitoringEnabled" = FALSE WHERE id = $1`, [device.id]);
    }
    if (commandType === 'PREVENT_WIPE') {
      await client.query(`UPDATE devices SET "wipeProtectionEnabled" = TRUE WHERE id = $1`, [device.id]);
    }
    if (commandType === 'ALLOW_WIPE') {
      await client.query(`UPDATE devices SET "wipeProtectionEnabled" = FALSE WHERE id = $1`, [device.id]);
    }

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId,
      action: 'DEVICE_COMMAND_ISSUED',
      severity: commandType === 'LOST_MODE' ? 'WARNING' : 'INFO',
      metadata: { command: commandType, reason },
    });

    await client.query('COMMIT');
    res.status(201).json(mapCommand(issued.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to issue command' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/audit-logs', async (req, res) => {
  try {
    const client = await pool.connect();
    try {
      const device = await loadDevice(client, req.params.deviceId, getUserId(req));
      if (!device) {
        res.status(404).json({ error: 'Device not found' });
        return;
      }

      const result = await client.query('SELECT * FROM device_audit_logs WHERE "deviceId" = $1 ORDER BY "createdAt" DESC', [device.id]);
      res.json(result.rows.map(mapAuditLog));
    } finally {
      client.release();
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load audit logs' });
  }
});

router.get('/devices/:deviceId/security-events', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureDeviceSecurityEventSchema(client);
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_security_events WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 100',
      [device.id]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load security events' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/storage-events', async (req, res) => {
  const client = await pool.connect();
  try {
    await ensureDeviceStorageEventSchema(client);
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const result = await client.query(
      'SELECT * FROM device_storage_events WHERE "deviceId" = $1 ORDER BY "createdAt" DESC LIMIT 100',
      [device.id]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load storage events' });
  } finally {
    client.release();
  }
});

router.get('/devices/:deviceId/heartbeats', async (req, res) => {
  try {
    const client = await pool.connect();
    try {
      const device = await loadDevice(client, req.params.deviceId, getUserId(req));
      if (!device) {
        res.status(404).json({ error: 'Device not found' });
        return;
      }

      const result = await client.query('SELECT * FROM device_heartbeats WHERE "deviceId" = $1 ORDER BY "createdAt" DESC', [device.id]);
      res.json(result.rows.map(mapHeartbeat));
    } finally {
      client.release();
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load heartbeats' });
  }
});

router.post('/device-agent/heartbeat', async (req, res) => {
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const inserted = await client.query(
      `
        INSERT INTO device_heartbeats (id, "deviceId", battery, gps, rooted, charging, network)
        VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
        RETURNING *
      `,
      [
        createId(),
        device.id,
        typeof req.body?.battery === 'number' ? req.body.battery : null,
        req.body?.gps && typeof req.body.gps === 'object' ? JSON.stringify(req.body.gps) : null,
        typeof req.body?.rooted === 'boolean' ? req.body.rooted : null,
        typeof req.body?.charging === 'boolean' ? req.body.charging : null,
        req.body?.network ? String(req.body.network) : null,
      ]
    );

    await client.query(
      `
        UPDATE devices
        SET status = 'ONLINE',
            "lastSyncAt" = NOW()
        WHERE id = $1
      `,
      [device.id]
    );

    if (req.body?.rooted === true || device.status !== 'ONLINE') await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_HEARTBEAT_RECEIVED',
      severity: req.body?.rooted ? 'CRITICAL' : 'INFO',
      metadata: { battery: req.body?.battery ?? null, network: req.body?.network ?? null },
    });

    // GPS carried in a heartbeat is a location report like any other: validated and stored once, through the shared service, so it
    // lands in the same table the maps read. A heartbeat whose GPS is unusable is still accepted as a heartbeat.
    let gpsStored = null;
    let gpsReport = null;
    if (req.body?.gps && typeof req.body.gps === 'object') {
      const gps = req.body.gps;
      // The heartbeat's own capture time applies to its GPS when the GPS block carries none.
      const gpsChecked = locations.validateLocationReport({
        ...gps,
        battery: gps.battery ?? req.body?.battery,
        networkType: gps.networkType ?? req.body?.network,
        recordedAt: gps.recordedAt ?? gps.capturedAt ?? gps.timestamp ?? req.body?.recordedAt ?? req.body?.capturedAt ?? req.body?.timestamp,
      });
      if (gpsChecked.ok) {
        gpsReport = gpsChecked.report;
        gpsStored = await locations.recordLocation(client, { userId: device.userId, deviceId: device.id, report: gpsReport, source: 'DEVICE_HEARTBEAT', createId });
        if (gpsStored.suspicious) await locations.auditLocation(client, { userId: device.userId, deviceId: device.id, report: gpsReport, stored: gpsStored, source: 'DEVICE_HEARTBEAT', createId });
      }
    }

    await client.query('COMMIT');

    if (gpsStored) locations.publishLocation({ userId: device.userId, deviceId: device.id, report: gpsReport, stored: gpsStored });

    res.status(201).json(mapHeartbeat(inserted.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to persist heartbeat' });
  } finally {
    client.release();
  }
});

// Returns the most recent GPS heartbeat per device for the authenticated user
// One latest position per device, from BOTH places a position can be recorded: location reports (device_locations, written by the
// mobile app's /mobile/location/heartbeat and the agent's location-heartbeat) and GPS in generic heartbeats (device_heartbeats).
// The newer of the two wins, so the dashboard map agrees with My Devices and Lost/Stolen Recovery. Coordinates outside the valid
// range, or missing, are dropped rather than plotted. 0,0 is a valid coordinate and is kept.
async function latestPositionsForUser(db, userId) {
  await locations.ensureLocationSchema(db);
  const result = await db.query(
    `SELECT DISTINCT ON ("deviceId") "deviceId", lat, lng, address, city, accuracy, source, suspicious, "recordedAt"
       FROM (
         SELECT dl."deviceId" AS "deviceId", dl.lat::double precision AS lat, dl.lng::double precision AS lng,
                dl.address, dl.city, dl.accuracy::double precision AS accuracy, dl.source AS source, dl.suspicious AS suspicious, dl."recordedAt" AS "recordedAt"
           FROM device_locations dl
           JOIN devices d ON d.id = dl."deviceId" AND d."userId" = $1
          WHERE dl."userId" = $1
         UNION ALL
         -- Legacy fallback only: GPS carried in a heartbeat is now also written to device_locations (shared location service), and a
         -- heartbeat row is stamped with its arrival time, which would outrank a correctly ordered (e.g. delayed offline) report. So raw
         -- heartbeat GPS counts only for a device that has no device_locations rows at all (data from before that change).
         SELECT dh."deviceId", (dh.gps->>'lat')::double precision, (dh.gps->>'lng')::double precision,
                NULL, NULL, NULL, 'HEARTBEAT', FALSE, dh."createdAt"
           FROM device_heartbeats dh
           JOIN devices d ON d.id = dh."deviceId"
          WHERE d."userId" = $1 AND dh.gps IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM device_locations x WHERE x."deviceId" = dh."deviceId")
       ) positions
      WHERE lat IS NOT NULL AND lng IS NOT NULL AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180
      ORDER BY "deviceId", "recordedAt" DESC`,
    [userId]
  );
  return result.rows;
}

router.get('/devices/location/latest', async (req, res) => {
  try {
    const userId = getUserId(req);
    const client = await pool.connect();
    let rows;
    try {
      await ensureLocateSchema(client);
      rows = await latestPositionsForUser(client, userId);
    } finally {
      client.release();
    }
    res.set('Cache-Control', 'private, no-store').json(
      rows.map((row) => ({
        deviceId: row.deviceId,
        lat: row.lat,
        lng: row.lng,
        address: row.address || undefined,
        city: row.city || undefined,
        accuracy: row.accuracy ?? undefined,
        source: row.source || undefined,
        suspicious: row.suspicious === true ? true : undefined,
        recordedAt: row.recordedAt.toISOString(),
        updatedAt: row.recordedAt.toISOString(), // kept for older clients
        freshness: locations.classifyFreshness(row.recordedAt),
      }))
    );
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load latest locations' });
  }
});

// Server-Sent Events stream: emits { deviceId, lat, lng, updatedAt } whenever a
// heartbeat with GPS arrives for any device belonging to the authenticated user.
router.get('/devices/location/stream', async (req, res) => {
  const userId = getUserId(req);
  const releaseSlot = acquireStreamSlot(userId);
  if (!releaseSlot) {
    res.status(429).json({ error: 'Too many open location streams for this account', code: 'STREAM_LIMIT' });
    return;
  }
  // Ends the stream when the session is revoked or the access token expires (requireAuth only checks at connect time).
  const stopWatching = watchStreamSession({ req, res, pool, userId });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx buffering
  res.flushHeaders();

  // Push the latest known position for each device immediately on connect
  try {
    const initial = { rows: await latestPositionsForUser(pool, userId) };
    for (const row of initial.rows) {
      const payload = JSON.stringify({
        deviceId: row.deviceId,
        lat: row.lat,
        lng: row.lng,
        accuracy: row.accuracy ?? undefined,
        updatedAt: row.recordedAt.toISOString(),
      });
      res.write(`data: ${payload}\n\n`);
    }
  } catch (_) {
    // Non-fatal: client will still receive live events
  }

  // Forward real-time events to this client
  const onLocation = (event) => {
    if (event.userId !== userId) return;
    if (typeof revokedDevices !== 'undefined' && revokedDevices.has(String(event.deviceId))) return;
    const payload = JSON.stringify({
      deviceId: event.deviceId,
      lat: event.lat,
      lng: event.lng,
      updatedAt: event.updatedAt,
    });
    res.write(`data: ${payload}\n\n`);
  };

  locationEmitter.on('location', onLocation);
  // R8.5: when a device changes owner, this stream (if it belongs to the previous owner) stops carrying it at once.
  const revokedDevices = new Set();
  const onRevoked = (event) => { if (String(event.userId) === String(userId)) revokedDevices.add(String(event.deviceId)); };
  require('../services/device-transfer').emitter.on('revoked', onRevoked);

  // Keep-alive comment every 25 seconds (prevents proxy timeouts)
  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25_000);

  // Both ends are listened to: the response closing is the reliable signal that the client went away. Cleanup is idempotent.
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    locationEmitter.off('location', onLocation);
    require('../services/device-transfer').emitter.off('revoked', onRevoked);
    clearInterval(keepAlive);
    stopWatching();
    releaseSlot();
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
});

// Location requests have their own status route. A successful completion is only
// accepted with the location heartbeat below, so a command cannot report success
// without storing a validated location for the same owner and device.
router.post('/device-agent/location-status', async (req, res) => {
  const commandId = String(req.body?.commandId || '').trim();
  const deviceId = String(req.body?.deviceId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();
  const failureReason = String(req.body?.failureReason || '').trim().slice(0, 300) || null;
  if (!commandId || !deviceId || !['ACKNOWLEDGED', 'RUNNING', 'FAILED'].includes(status)) {
    return res.status(400).json({error: 'commandId, deviceId and a valid location status are required.'});
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = getUserId(req);
    const found = await client.query(
      `SELECT * FROM device_commands
        WHERE id = $1 AND "userId" = $2 AND "deviceId" = $3 AND command = 'LOCATE_DEVICE'
        FOR UPDATE`,
      [commandId, userId, deviceId],
    );
    const command = found.rows[0];
    if (!command) {
      await client.query('ROLLBACK');
      return res.status(404).json({error: 'Location command not found.'});
    }
    const current = String(command.status || '').toUpperCase();
    const allowed = current === status || (
      ['QUEUED', 'SENT'].includes(current) && ['ACKNOWLEDGED', 'RUNNING', 'FAILED'].includes(status)
    ) || (current === 'ACKNOWLEDGED' && ['RUNNING', 'FAILED'].includes(status)) || (current === 'RUNNING' && status === 'FAILED');
    if (!allowed) {
      await client.query('ROLLBACK');
      return res.status(409).json({code: 'INVALID_COMMAND_TRANSITION', error: 'The location command is no longer active.'});
    }
    const updated = await client.query(
      `UPDATE device_commands
          SET status = $1,
              "acknowledgedAt" = CASE WHEN $1 IN ('ACKNOWLEDGED', 'RUNNING') THEN COALESCE("acknowledgedAt", NOW()) ELSE "acknowledgedAt" END,
              "failedAt" = CASE WHEN $1 = 'FAILED' THEN NOW() ELSE "failedAt" END,
              "failureReason" = CASE WHEN $1 = 'FAILED' THEN $2 ELSE NULL END
        WHERE id = $3
        RETURNING *`,
      [status, failureReason, commandId],
    );
    await insertAuditLog(client, {
      userId,
      deviceId,
      commandId,
      action: status === 'FAILED' ? 'DEVICE_LOCATION_COMMAND_FAILED' : 'DEVICE_LOCATION_COMMAND_STATUS',
      severity: status === 'FAILED' ? 'WARNING' : 'INFO',
      metadata: {status, failureReason},
    });
    await client.query('COMMIT');
    return res.json(mapCommand(updated.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(500).json({error: 'Unable to record location command status.'});
  } finally {
    client.release();
  }
});

router.post('/device-agent/command-status', async (req, res) => {
  return res.status(410).json({error:'Unsigned command status updates are disabled.'});
  /* istanbul ignore next -- retained temporarily for migration reference */
  const commandId = String(req.body?.commandId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();

  if (!commandId || !COMMAND_STATUSES.has(status)) {
    res.status(400).json({ error: 'commandId and valid status are required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT * FROM device_commands WHERE id = $1', [commandId]);
    if (existing.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Command not found' });
      return;
    }

    const timestamps = {
      ACKNOWLEDGED: '"acknowledgedAt"',
      RUNNING: '"acknowledgedAt"',
      COMPLETED: '"completedAt"',
      FAILED: '"failedAt"',
    };

    const timestampColumn = timestamps[status];
    const updateSql = timestampColumn
      ? `UPDATE device_commands SET status = $1, ${timestampColumn} = NOW(), "failureReason" = $2 WHERE id = $3 RETURNING *`
      : 'UPDATE device_commands SET status = $1, "failureReason" = $2 WHERE id = $3 RETURNING *';

    const updated = await client.query(updateSql, [status, String(req.body?.failureReason || '').trim() || null, commandId]);

    await insertAuditLog(client, {
      userId: updated.rows[0].userId,
      deviceId: updated.rows[0].deviceId,
      commandId,
      action: 'DEVICE_COMMAND_STATUS_UPDATED',
      severity: status === 'FAILED' ? 'CRITICAL' : 'INFO',
      metadata: { status, failureReason: updated.rows[0].failureReason || null },
    });

    await client.query('COMMIT');
    res.json(mapCommand(updated.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to update command status' });
  } finally {
    client.release();
  }
});

router.post('/device-agent/lock-status', async (req, res) => {
  return res.status(410).json({error:'Unsigned lock status updates are disabled.'});
  /* istanbul ignore next -- retained temporarily for migration reference */
  const commandId = String(req.body?.commandId || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();

  if (!commandId || !COMMAND_STATUSES.has(status)) {
    res.status(400).json({ error: 'commandId and valid status are required' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT * FROM device_commands WHERE id = $1', [commandId]);
    if (existing.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Command not found' });
      return;
    }

    const timestamps = {
      ACKNOWLEDGED: '"acknowledgedAt"',
      RUNNING: '"acknowledgedAt"',
      COMPLETED: '"completedAt"',
      FAILED: '"failedAt"',
    };

    const timestampColumn = timestamps[status];
    const updateSql = timestampColumn
      ? `UPDATE device_commands SET status = $1, ${timestampColumn} = NOW(), "failureReason" = $2 WHERE id = $3 RETURNING *`
      : 'UPDATE device_commands SET status = $1, "failureReason" = $2 WHERE id = $3 RETURNING *';

    const updated = await client.query(updateSql, [status, String(req.body?.failureReason || '').trim() || null, commandId]);

    await insertAuditLog(client, {
      userId: updated.rows[0].userId,
      deviceId: updated.rows[0].deviceId,
      commandId,
      action: 'DEVICE_LOCK_STATUS_UPDATED',
      severity: status === 'FAILED' ? 'CRITICAL' : 'INFO',
      metadata: { status, failureReason: updated.rows[0].failureReason || null },
    });

    await client.query('COMMIT');
    res.json(mapCommand(updated.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to update lock status' });
  } finally {
    client.release();
  }
});

module.exports = router;

const { Router } = require('express');
const crypto = require('crypto');
const EventEmitter = require('events');
const { pool } = require('../db');
const { resolveUserId } = require('../lib/request-user');
const { verifyAccessToken } = require('../middleware/auth');

const router = Router();
let compatibilityEnsured = false;

// In-memory pub/sub for SSE location updates
const locationEmitter = new EventEmitter();
locationEmitter.setMaxListeners(500);

const DEVICE_TYPES = new Set(['PHONE', 'TABLET', 'LAPTOP', 'DESKTOP', 'OTHER']);
const COMMAND_TYPES = new Set([
  'SYNC_NOW',
  'REMOTE_LOCK',
  'PREVENT_WIPE',
  'ALLOW_WIPE',
  'GENERATE_REPORT',
  'ENABLE_MONITORING',
  'DISABLE_MONITORING',
  'LOST_MODE',
  'REVOKE_DEVICE',
]);
const COMMAND_STATUSES = new Set(['QUEUED', 'SENT', 'ACKNOWLEDGED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED']);

function getUserId(req) {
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

function getAuthContext(req) {
  const header = String(req.headers?.authorization || '');
  if (!header.startsWith('Bearer ')) {
    return {};
  }

  try {
    return verifyAccessToken(header.slice('Bearer '.length));
  } catch {
    return {};
  }
}

async function ensureUserForDeviceRegistration(client, req, userId) {
  const auth = getAuthContext(req);
  const planId = normalizePlanId(auth.planId || auth.plan || auth.tier || 'free');
  const email = `${String(userId).replace(/[^a-z0-9._-]/gi, '-')}@isavecloud.local`;
  const name = String(auth.email || '').toLowerCase() === 'jwonder@isavecloud.com' ? 'Jerry Wonder' : 'Device Owner';
  await client.query(
    `
      INSERT INTO users (id, email, name, "createdAt")
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (id)
      DO UPDATE SET
        email = EXCLUDED.email,
        name = COALESCE(users.name, EXCLUDED.name)
    `,
    [String(userId), email, name],
  );

  return planId;
}

async function loadUserLimits(client, userId, planHint = null) {
  const userResult = await client.query(
    'SELECT plan_id, max_devices, storage_limit_gb, subscription_status FROM users WHERE id::text = $1 LIMIT 1',
    [String(userId)]
  );

  const user = userResult.rows[0] || {};
  const planId = normalizePlanId(planHint || user.plan_id);

  return {
    planId,
    subscriptionStatus: String(user.subscription_status || 'active'),
    maxDevices:
      user.max_devices == null
        ? (planId === 'enterprise' ? null : planId === 'pro' ? 25 : planId === 'basic' ? 5 : 1)
        : Number(user.max_devices),
  };
}

function createId() {
  return crypto.randomUUID();
}

function emptyToNull(value) {
  const text = String(value || '').trim();
  return text ? text : null;
}

function hashIdentifier(value) {
  const text = emptyToNull(value);
  return text ? crypto.createHash('sha256').update(text).digest('hex') : null;
}

function protectIdentifierForDemo(value) {
  const text = emptyToNull(value);
  return text ? Buffer.from(text, 'utf8').toString('base64') : null;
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

function mapDevice(row) {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    type: row.type,
    model: row.model || undefined,
    registrationSource: row.registration_source || undefined,
    brand: row.brand || undefined,
    modelNumber: row.model_number || undefined,
    serialNumber: row.serialNumber || undefined,
    imei: row.imei || undefined,
    imeiHash: row.imei_hash || undefined,
    osFamily: row.os_family || undefined,
    osVersion: row.os_version || undefined,
    storageCapacity: row.storage_capacity || undefined,
    color: row.color || undefined,
    deviceImageUrl: row.device_image_url || undefined,
    customImageUrl: row.custom_image_url || undefined,
    trustStatus: row.trust_status || undefined,
    status: row.status,
    storageUsedGb: row.storageUsedGb,
    storageTotalGb: row.storageTotalGb,
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : undefined,
    location: undefined,
    wipeProtectionEnabled: row.wipeProtectionEnabled,
    factoryResetProtectionEnabled: row.factoryResetProtectionEnabled,
    remoteLockEnabled: row.remoteLockEnabled,
    monitoringEnabled: row.monitoringEnabled,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapCommand(row) {
  return {
    id: row.id,
    deviceId: row.deviceId,
    command: row.command,
    status: row.status,
    reason: row.reason || undefined,
    payload: row.payload || undefined,
    issuedAt: row.issuedAt.toISOString(),
    sentAt: row.sentAt ? row.sentAt.toISOString() : undefined,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : undefined,
    completedAt: row.completedAt ? row.completedAt.toISOString() : undefined,
    failedAt: row.failedAt ? row.failedAt.toISOString() : undefined,
    failureReason: row.failureReason || undefined,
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

async function ensureCompatibility(client) {
  if (compatibilityEnsured) return;
  await client.query('DROP TRIGGER IF EXISTS devices_set_updated_at ON devices');
  compatibilityEnsured = true;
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

router.post('/devices', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const type = String(req.body?.type || '').trim().toUpperCase();
  const model = String(req.body?.model || '').trim() || null;
  const serialNumber = String(req.body?.serialNumber || '').trim() || null;
  const imei = String(req.body?.imei || '').trim() || null;
  const storageTotalGb = Number(req.body?.storageTotalGb || 128);
  const registrationSource = emptyToNull(req.body?.registrationSource) || 'manual';
  const brand = emptyToNull(req.body?.brand);
  const modelNumber = emptyToNull(req.body?.modelNumber);
  const osFamily = emptyToNull(req.body?.osFamily);
  const osVersion = emptyToNull(req.body?.osVersion);
  const storageCapacity = emptyToNull(req.body?.storageCapacity);
  const color = emptyToNull(req.body?.color);
  const deviceImageUrl = emptyToNull(req.body?.deviceImageUrl);
  const customImageUrl = emptyToNull(req.body?.customImageUrl);
  const trustStatus = emptyToNull(req.body?.trustStatus) || 'pending';

  if (!name) {
    res.status(400).json({ error: 'Device name is required' });
    return;
  }

  if (!DEVICE_TYPES.has(type)) {
    res.status(400).json({ error: 'Invalid device type' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = getUserId(req);
    const planHint = await ensureUserForDeviceRegistration(client, req, userId);
    const userLimits = await loadUserLimits(client, userId, planHint);
    if (userLimits.maxDevices != null) {
      const currentCountResult = await client.query('SELECT COUNT(*)::int AS count FROM devices WHERE "userId" = $1', [userId]);
      const currentCount = Number(currentCountResult.rows[0]?.count || 0);
      if (currentCount >= userLimits.maxDevices) {
        await client.query('ROLLBACK');
        res.status(402).json({
          error: 'Device limit reached',
          upgradeRequired: true,
          currentPlan: userLimits.planId,
          requiredPlan: 'basic',
          limits: { devices: userLimits.maxDevices },
        });
        return;
      }
    }

    const created = await client.query(
      `
        INSERT INTO devices (
          id, "userId", name, type, model, "serialNumber", imei,
          "storageTotalGb", registration_source, brand, model_number,
          serial_number_encrypted, imei_encrypted, imei_hash, os_family,
          os_version, storage_capacity, color, device_image_url, custom_image_url,
          trust_status, "updatedAt"
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11,
          $12, $13, $14, $15,
          $16, $17, $18, $19, $20,
          $21, NOW()
        )
        RETURNING *
      `,
      [
        createId(),
        userId,
        name,
        type,
        model,
        serialNumber,
        imei,
        Number.isFinite(storageTotalGb) ? storageTotalGb : 128,
        registrationSource,
        brand,
        modelNumber,
        protectIdentifierForDemo(serialNumber),
        protectIdentifierForDemo(imei),
        hashIdentifier(imei),
        osFamily,
        osVersion,
        storageCapacity,
        color,
        deviceImageUrl,
        customImageUrl,
        trustStatus,
      ]
    );

    await insertAuditLog(client, {
      userId: getUserId(req),
      deviceId: created.rows[0].id,
      action: 'DEVICE_REGISTERED',
      metadata: { name, type, model, registrationSource, brand, modelNumber },
    });

    await client.query('COMMIT');
    res.status(201).json(mapDevice(created.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to register device' });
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

router.post('/devices/:deviceId/lock', async (req, res) => {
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

    const command = await enqueueDeviceCommand(client, {
      userId: device.userId,
      deviceId: device.id,
      command: 'REMOTE_LOCK',
      reason: 'Lock requested from web lock menu',
      payload: {
        triggerLostMode: Boolean(req.body?.triggerLostMode),
      },
    });

    await client.query('UPDATE devices SET status = $1 WHERE id = $2', ['LOCKED', device.id]);

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      commandId: command.id,
      action: 'DEVICE_LOCK_QUEUED',
      severity: 'WARNING',
      metadata: { triggerLostMode: Boolean(req.body?.triggerLostMode) },
    });

    await client.query('COMMIT');
    res.status(201).json({
      ok: true,
      command: mapCommand(command),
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
      batteryHealth: 'Good',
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

router.post('/devices/:deviceId/backup-now', async (req, res) => {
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

router.post('/devices/:deviceId/secure-freeze', async (req, res) => {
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
      command: 'REMOTE_LOCK',
      reason,
      payload: { freeze: true },
    });

    await client.query('UPDATE devices SET status = $1 WHERE id = $2', ['LOCKED', device.id]);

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

router.post('/devices/:deviceId/wipe', async (req, res) => {
  const verificationCode = String(req.body?.verificationCode || '').trim();
  if (!verificationCode) {
    res.status(400).json({ error: 'verificationCode is required' });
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

router.delete('/devices/:deviceId/remove', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const device = await loadDevice(client, req.params.deviceId, getUserId(req));
    if (!device) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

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

router.delete('/devices/:deviceId/delete-permanently', async (req, res) => {
  const verificationCode = String(req.body?.verificationCode || '').trim();
  if (!verificationCode) {
    res.status(400).json({ error: 'verificationCode is required' });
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

router.delete('/devices/:deviceId', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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

router.post('/devices/:deviceId/locate', async (req, res) => {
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

    const inserted = await client.query(
      `
        INSERT INTO device_locations (
          id,
          "userId",
          "deviceId",
          lat,
          lng,
          address,
          city,
          region,
          country,
          accuracy,
          battery,
          "networkType",
          "markerColor",
          source,
          "recordedAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'PANEL', NOW())
        RETURNING *
      `,
      [
        createId(),
        userId,
        deviceId,
        Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : null,
        Number.isFinite(Number(req.body?.lng)) ? Number(req.body.lng) : null,
        req.body?.address ? String(req.body.address) : null,
        req.body?.city ? String(req.body.city) : null,
        req.body?.region ? String(req.body.region) : null,
        req.body?.country ? String(req.body.country) : null,
        Number.isFinite(Number(req.body?.accuracy)) ? Number(req.body.accuracy) : null,
        Number.isFinite(Number(req.body?.battery)) ? Number(req.body.battery) : null,
        req.body?.networkType ? String(req.body.networkType) : null,
        req.body?.markerColor ? String(req.body.markerColor) : 'blue',
      ],
    );

    await insertAuditLog(client, {
      userId,
      deviceId,
      action: 'DEVICE_LOCATION_MANUAL_UPSERT',
      metadata: {
        lat: inserted.rows[0].lat,
        lng: inserted.rows[0].lng,
        source: 'PANEL',
      },
    });

    await client.query('COMMIT');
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
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);

  if (!deviceId || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'deviceId, lat, and lng are required' });
    return;
  }

  const client = await pool.connect();
  try {
    await ensureCompatibility(client);
    await ensureLocateSchema(client);
    await client.query('BEGIN');

    const deviceResult = await client.query('SELECT * FROM devices WHERE id = $1', [deviceId]);
    if (deviceResult.rowCount === 0) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const device = deviceResult.rows[0];

    const inserted = await client.query(
      `
        INSERT INTO device_locations (id, "userId", "deviceId", lat, lng, address, accuracy, battery, "networkType", source, "recordedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DEVICE_AGENT', NOW())
        RETURNING *
      `,
      [
        createId(),
        device.userId,
        deviceId,
        lat,
        lng,
        req.body?.address ? String(req.body.address) : null,
        typeof req.body?.accuracy === 'number' ? req.body.accuracy : null,
        typeof req.body?.battery === 'number' ? req.body.battery : null,
        req.body?.networkType ? String(req.body.networkType) : null,
      ]
    );

    await client.query(
      `
        UPDATE devices
        SET status = 'ONLINE',
            "lastSyncAt" = NOW()
        WHERE id = $1
      `,
      [deviceId]
    );

    if (req.body?.commandId) {
      await client.query(
        `
          UPDATE device_commands
          SET status = 'COMPLETED',
              "completedAt" = NOW(),
              result = $2::jsonb
          WHERE id = $1
        `,
        [
          String(req.body.commandId),
          JSON.stringify({
            lat,
            lng,
            address: req.body?.address ?? null,
            accuracy: typeof req.body?.accuracy === 'number' ? req.body.accuracy : null,
            battery: typeof req.body?.battery === 'number' ? req.body.battery : null,
            networkType: req.body?.networkType ?? null,
          }),
        ]
      );
    }

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId,
      commandId: req.body?.commandId ? String(req.body.commandId) : null,
      action: 'DEVICE_LOCATION_HEARTBEAT_RECEIVED',
      metadata: {
        lat,
        lng,
        accuracy: req.body?.accuracy ?? null,
        battery: req.body?.battery ?? null,
      },
    });

    await client.query('COMMIT');

    locationEmitter.emit('location', {
      deviceId,
      userId: device.userId,
      lat,
      lng,
      updatedAt: new Date().toISOString(),
    });

    res.status(201).json(mapLocation(inserted.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to ingest location heartbeat' });
  } finally {
    client.release();
  }
});

router.post('/devices/:deviceId/commands', async (req, res) => {
  const commandType = String(req.body?.command || '').trim().toUpperCase();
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

    const commandId = createId();
    const issued = await client.query(
      `
        INSERT INTO device_commands (id, "userId", "deviceId", command, status, reason, payload, "sentAt")
        VALUES ($1, $2, $3, $4, 'SENT', $5, $6::jsonb, NOW())
        RETURNING *
      `,
      [commandId, device.userId, device.id, commandType, reason, JSON.stringify(req.body?.payload || {})]
    );

    if (commandType === 'REMOTE_LOCK' || commandType === 'LOST_MODE') {
      await client.query(`UPDATE devices SET status = 'LOCKED' WHERE id = $1`, [device.id]);
    }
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

    await insertAuditLog(client, {
      userId: device.userId,
      deviceId: device.id,
      action: 'DEVICE_HEARTBEAT_RECEIVED',
      severity: req.body?.rooted ? 'CRITICAL' : 'INFO',
      metadata: { battery: req.body?.battery ?? null, network: req.body?.network ?? null },
    });

    await client.query('COMMIT');

    // Broadcast live location update to any SSE clients subscribed for this user
    if (typeof req.body?.gps?.lat === 'number' && typeof req.body?.gps?.lng === 'number') {
      locationEmitter.emit('location', {
        deviceId: device.id,
        userId: device.userId,
        lat: req.body.gps.lat,
        lng: req.body.gps.lng,
        updatedAt: new Date().toISOString(),
      });
    }

    res.status(201).json(mapHeartbeat(inserted.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to persist heartbeat' });
  } finally {
    client.release();
  }
});

// Returns the most recent GPS heartbeat per device for the authenticated user
router.get('/devices/location/latest', async (req, res) => {
  try {
    const userId = getUserId(req);
    const result = await pool.query(
      `SELECT DISTINCT ON (dh."deviceId")
         dh."deviceId" AS "deviceId",
         (dh.gps->>'lat')::double precision AS lat,
         (dh.gps->>'lng')::double precision AS lng,
         dh."createdAt"
       FROM device_heartbeats dh
       JOIN devices d ON d.id = dh."deviceId"
       WHERE d."userId" = $1
         AND dh.gps IS NOT NULL
       ORDER BY dh."deviceId", dh."createdAt" DESC`,
      [userId]
    );
    res.json(
      result.rows.map((row) => ({
        deviceId: row.deviceId,
        lat: row.lat,
        lng: row.lng,
        updatedAt: row.createdAt.toISOString(),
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

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx buffering
  res.flushHeaders();

  // Push the latest known position for each device immediately on connect
  try {
    const initial = await pool.query(
      `SELECT DISTINCT ON (dh."deviceId")
         dh."deviceId" AS "deviceId",
         (dh.gps->>'lat')::double precision AS lat,
         (dh.gps->>'lng')::double precision AS lng,
         dh."createdAt"
       FROM device_heartbeats dh
       JOIN devices d ON d.id = dh."deviceId"
       WHERE d."userId" = $1
         AND dh.gps IS NOT NULL
       ORDER BY dh."deviceId", dh."createdAt" DESC`,
      [userId]
    );
    for (const row of initial.rows) {
      const payload = JSON.stringify({
        deviceId: row.deviceId,
        lat: row.lat,
        lng: row.lng,
        updatedAt: row.createdAt.toISOString(),
      });
      res.write(`data: ${payload}\n\n`);
    }
  } catch (_) {
    // Non-fatal: client will still receive live events
  }

  // Forward real-time events to this client
  const onLocation = (event) => {
    if (event.userId !== userId) return;
    const payload = JSON.stringify({
      deviceId: event.deviceId,
      lat: event.lat,
      lng: event.lng,
      updatedAt: event.updatedAt,
    });
    res.write(`data: ${payload}\n\n`);
  };

  locationEmitter.on('location', onLocation);

  // Keep-alive comment every 25 seconds (prevents proxy timeouts)
  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25_000);

  req.on('close', () => {
    locationEmitter.off('location', onLocation);
    clearInterval(keepAlive);
  });
});

router.post('/device-agent/command-status', async (req, res) => {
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

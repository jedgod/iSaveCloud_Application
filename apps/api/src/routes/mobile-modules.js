const {Router} = require('express');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {requireSensitiveAction} = require('../security/session-risk');

const router = Router();

function getUserId(req) {
  return String(req.user?.id || req.user?.user_id || 'local-demo-user');
}

async function ensureMobileTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS family_contacts (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'trusted_contact',
      status TEXT NOT NULL DEFAULT 'pending',
      can_recover BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS mobile_activity_logs (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      created_at TIMESTAMP DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS mobile_user_settings (
      user_id TEXT PRIMARY KEY,
      biometric BOOLEAN DEFAULT true,
      lost_mode_alerts BOOLEAN DEFAULT true,
      location_heartbeat BOOLEAN DEFAULT true,
      trusted_contact_alerts BOOLEAN DEFAULT true,
      evidence_auto_backup BOOLEAN DEFAULT false,
      two_factor BOOLEAN DEFAULT true,
      appearance_mode TEXT DEFAULT 'system',
      language_code TEXT DEFAULT 'en-US',
      updated_at TIMESTAMP DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      priority TEXT DEFAULT 'standard',
      status TEXT DEFAULT 'open',
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS support_ticket_attachments (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      storage_path TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS support_ticket_attachments_ticket_idx
      ON support_ticket_attachments(ticket_id, user_id);

    ALTER TABLE mobile_user_settings
      ADD COLUMN IF NOT EXISTS notification_account TEXT DEFAULT 'EMAIL_PUSH',
      ADD COLUMN IF NOT EXISTS notification_devices TEXT DEFAULT 'EMAIL_PUSH',
      ADD COLUMN IF NOT EXISTS notification_recovery TEXT DEFAULT 'EMAIL_PUSH',
      ADD COLUMN IF NOT EXISTS notification_backup TEXT DEFAULT 'PUSH',
      ADD COLUMN IF NOT EXISTS notification_marketing TEXT DEFAULT 'EMAIL',
      ADD COLUMN IF NOT EXISTS appearance_mode TEXT DEFAULT 'system',
      ADD COLUMN IF NOT EXISTS language_code TEXT DEFAULT 'en-US';

    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'United States',
      ADD COLUMN IF NOT EXISTS avatar_url TEXT,
      ADD COLUMN IF NOT EXISTS account_deleted_at TIMESTAMP;
  `);
}

// Columns for the Device Triggers results the phone files in the Activity Log (a key so a retry never adds one twice, and the table's columns). ALTER TABLE takes a brief
// table lock even when the column exists, so this runs once per server start, not on every request.
let activitySchemaReady = null;
function ensureActivitySchema() {
  if (!activitySchemaReady) {
    activitySchemaReady = pool
      .query(`
        ALTER TABLE mobile_activity_logs ADD COLUMN IF NOT EXISTS client_key TEXT;
        ALTER TABLE mobile_activity_logs ADD COLUMN IF NOT EXISTS meta JSONB;
        CREATE UNIQUE INDEX IF NOT EXISTS mobile_activity_logs_client_key
          ON mobile_activity_logs (user_id, client_key) WHERE client_key IS NOT NULL;
      `)
      .catch(error => {
        activitySchemaReady = null; // try again on the next request
        throw error;
      });
  }
  return activitySchemaReady;
}

async function logMobileActivity(
  userId,
  type,
  title,
  description,
  severity = 'info',
) {
  await ensureMobileTables();
  await pool.query(
    `
      INSERT INTO mobile_activity_logs (user_id, type, title, description, severity)
      VALUES ($1, $2, $3, $4, $5)
    `,
    [userId, type, title, description, severity],
  );
}

function mapSettings(row) {
  return {
    biometric: Boolean(row.biometric),
    lostModeAlerts: Boolean(row.lost_mode_alerts),
    locationHeartbeat: Boolean(row.location_heartbeat),
    trustedContactAlerts: Boolean(row.trusted_contact_alerts),
    evidenceAutoBackup: Boolean(row.evidence_auto_backup),
    twoFactor: Boolean(row.two_factor),
    notificationAccount: row.notification_account || 'EMAIL_PUSH',
    notificationDevices: row.notification_devices || 'EMAIL_PUSH',
    notificationRecovery: row.notification_recovery || 'EMAIL_PUSH',
    notificationBackup: row.notification_backup || 'PUSH',
    notificationMarketing: row.notification_marketing || 'EMAIL',
    appearance: normalizeAppearance(row.appearance_mode),
    language: normalizeLanguage(row.language_code),
  };
}

function normalizeAppearance(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ['light', 'dark', 'system'].includes(normalized)
    ? normalized
    : 'system';
}

function normalizeLanguage(value) {
  const normalized = String(value || '').trim();
  return ['en-US', 'en-GB', 'fr-FR', 'es-ES', 'de-DE', 'pt-BR'].includes(normalized)
    ? normalized
    : 'en-US';
}

function normalizeNotificationChannel(value, fallback) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase();
  return ['EMAIL_PUSH', 'EMAIL', 'PUSH', 'OFF'].includes(normalized)
    ? normalized
    : fallback;
}

async function safeAccountRows(sql, values) {
  try {
    const result = await pool.query(sql, values);
    return result.rows;
  } catch {
    return [];
  }
}

function normalizeRecoveryStatus(status) {
  const value = String(status || '').toLowerCase();
  if (value.includes('lost')) return 'lost_mode';
  if (value.includes('recover')) return 'recovered';
  return 'investigating';
}

function mapMobileRecoveryCase(row) {
  if (!row) return null;

  return {
    id: row.id,
    caseNumber: row.police_case_no || row.id,
    status: normalizeRecoveryStatus(row.status),
    deviceId: row.device_id,
    deviceName: row.device_name || 'Registered Device',
    lostModeTriggeredFrom: row.mobile_lost_mode_triggered_from || null,
    lostModeTargetDeviceId: row.mobile_lost_mode_target_device_id || null,
    policeReportReady: Boolean(row.mobile_police_report_ready),
  };
}

function mapMobileLocation(row) {
  if (!row || row.latitude == null || row.longitude == null) return null;

  return {
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: row.accuracy == null ? undefined : Number(row.accuracy),
    updatedAt: row.updatedAt
      ? new Date(row.updatedAt).toISOString()
      : new Date().toISOString(),
  };
}

const tableColumnsCache = new Map();

function quoteIdent(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function colRef(alias, column) {
  return `${alias}.${quoteIdent(column)}`;
}

async function getTableColumns(tableName) {
  if (tableColumnsCache.has(tableName)) return tableColumnsCache.get(tableName);

  const result = await pool.query(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = $1
    `,
    [tableName],
  );
  const columns = new Set(result.rows.map(row => row.column_name));
  tableColumnsCache.set(tableName, columns);
  return columns;
}

function pickColumn(columns, candidates, fallback = null) {
  return candidates.find(candidate => columns.has(candidate)) || fallback;
}

async function getRecoveryMobileSchema() {
  const [recoveryColumns, lostModeColumns] = await Promise.all([
    getTableColumns('recovery_cases'),
    getTableColumns('lost_mode_sessions'),
  ]);

  return {
    recovery: {
      userId: pickColumn(recoveryColumns, ['user_id', 'userId'], 'userId'),
      deviceId: pickColumn(
        recoveryColumns,
        ['device_id', 'deviceId'],
        'deviceId',
      ),
      policeCaseNo: pickColumn(recoveryColumns, [
        'police_case_no',
        'policeCaseNo',
      ]),
      openedAt: pickColumn(recoveryColumns, [
        'opened_at',
        'openedAt',
        'created_at',
        'createdAt',
      ]),
      lostModeTriggeredFrom: pickColumn(recoveryColumns, [
        'lost_mode_triggered_from',
        'lostModeTriggeredFrom',
      ]),
      lostModeTargetDeviceId: pickColumn(recoveryColumns, [
        'lost_mode_target_device_id',
        'lostModeTargetDeviceId',
      ]),
      policeReportReady: pickColumn(recoveryColumns, [
        'police_report_ready',
        'policeReportReady',
      ]),
    },
    lostMode: {
      recoveryCaseId: pickColumn(lostModeColumns, [
        'recovery_case_id',
        'recoveryCaseId',
      ]),
      generatePoliceCase: pickColumn(lostModeColumns, [
        'generate_police_case',
        'generatePoliceCase',
      ]),
      createdAt: pickColumn(lostModeColumns, [
        'created_at',
        'createdAt',
        'activated_at',
        'activatedAt',
      ]),
    },
  };
}

function buildActiveRecoveryCaseQuery(schema) {
  const rcUserId = colRef('rc', schema.recovery.userId);
  const rcDeviceId = colRef('rc', schema.recovery.deviceId);
  const rcPoliceCaseNo = schema.recovery.policeCaseNo
    ? colRef('rc', schema.recovery.policeCaseNo)
    : 'NULL';
  const rcLostModeFrom = schema.recovery.lostModeTriggeredFrom
    ? colRef('rc', schema.recovery.lostModeTriggeredFrom)
    : 'NULL';
  const rcLostModeTarget = schema.recovery.lostModeTargetDeviceId
    ? colRef('rc', schema.recovery.lostModeTargetDeviceId)
    : 'NULL';
  const rcPoliceReady = schema.recovery.policeReportReady
    ? colRef('rc', schema.recovery.policeReportReady)
    : 'NULL';
  const openedAtOrder = schema.recovery.openedAt
    ? `${colRef('rc', schema.recovery.openedAt)} DESC NULLS LAST`
    : 'rc.id DESC';

  const hasLostModeJoin = Boolean(schema.lostMode.recoveryCaseId);
  const lostModeJoin = hasLostModeJoin
    ? `
        LEFT JOIN LATERAL (
          SELECT *
          FROM lost_mode_sessions lm_inner
          WHERE ${colRef('lm_inner', schema.lostMode.recoveryCaseId)} = rc.id
          ORDER BY ${
            schema.lostMode.createdAt
              ? colRef('lm_inner', schema.lostMode.createdAt)
              : 'lm_inner.id'
          } DESC
          LIMIT 1
        ) lm ON TRUE
      `
    : '';
  const lostModeExists = hasLostModeJoin ? 'lm.id IS NOT NULL' : 'false';
  const lostModePoliceReady =
    hasLostModeJoin && schema.lostMode.generatePoliceCase
      ? colRef('lm', schema.lostMode.generatePoliceCase)
      : 'NULL';

  return `
    SELECT
      rc.id,
      rc.status,
      ${rcPoliceCaseNo} AS police_case_no,
      ${rcDeviceId} AS device_id,
      d.name AS device_name,
      COALESCE(
        ${rcLostModeFrom},
        CASE WHEN ${lostModeExists} THEN 'desktop_web' ELSE NULL END
      ) AS mobile_lost_mode_triggered_from,
      COALESCE(${rcLostModeTarget}, ${rcDeviceId}) AS mobile_lost_mode_target_device_id,
      COALESCE(${rcPoliceReady}, ${lostModePoliceReady}, false) AS mobile_police_report_ready
    FROM recovery_cases rc
    LEFT JOIN devices d ON d.id = ${rcDeviceId}
    ${lostModeJoin}
    WHERE ${rcUserId} = $1
      AND ($2::text = '' OR ${rcDeviceId} = $2)
    ORDER BY
      CASE
        WHEN UPPER(rc.status::text) IN ('LOST_MODE_ACTIVE', 'OPEN') THEN 0
        ELSE 1
      END,
      ${openedAtOrder}
    LIMIT 1
  `;
}

async function ensureMobileRecoveryTables() {
  await ensureMobileTables();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS device_locations (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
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

  await pool.query(`
    ALTER TABLE recovery_cases
    ADD COLUMN IF NOT EXISTS lost_mode_triggered_from TEXT
  `);
  await pool.query(`
    ALTER TABLE recovery_cases
    ADD COLUMN IF NOT EXISTS lost_mode_target_device_id TEXT
  `);
  await pool.query(`
    ALTER TABLE recovery_cases
    ADD COLUMN IF NOT EXISTS police_report_ready BOOLEAN DEFAULT false
  `);
}

async function seedFamilyContacts(userId) {
  const count = await pool.query(
    'SELECT COUNT(*)::int AS count FROM family_contacts WHERE user_id = $1',
    [userId],
  );
  if (count.rows[0]?.count > 0) return;

  await pool.query(
    `
      INSERT INTO family_contacts (user_id, name, email, role, status, can_recover)
      VALUES
        ($1, 'Michael Coffie', 'michael@example.com', 'trusted_contact', 'active', true),
        ($1, 'Mom', 'mom@example.com', 'viewer', 'pending', false)
    `,
    [userId],
  );
}

async function seedActivity(userId) {
  const count = await pool.query(
    'SELECT COUNT(*)::int AS count FROM mobile_activity_logs WHERE user_id = $1',
    [userId],
  );
  if (count.rows[0]?.count > 0) return;

  await pool.query(
    `
      INSERT INTO mobile_activity_logs (user_id, type, title, description, severity)
      VALUES
        ($1, 'device', 'Device registered', 'Mom''s iPhone 14 was added to the vault.', 'info'),
        ($1, 'location', 'Location heartbeat', 'Device location signal synchronized successfully.', 'info'),
        ($1, 'warning', 'New SIM detected', 'Carrier/SIM metadata changed and was recorded for review.', 'warning'),
        ($1, 'file', 'Evidence report exported', 'Basic evidence timeline PDF was generated.', 'info')
    `,
    [userId],
  );
}

router.get('/mobile/recovery/active', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const requestedDeviceId = String(req.query?.deviceId || '').trim();
    await ensureMobileRecoveryTables();

    const schema = await getRecoveryMobileSchema();
    const caseResult = await pool.query(buildActiveRecoveryCaseQuery(schema), [
      userId,
      requestedDeviceId,
    ]);

    const recoveryCase = caseResult.rows[0] || null;
    let targetDeviceId = recoveryCase?.device_id || requestedDeviceId;

    if (!targetDeviceId) {
      const latestDevice = await pool.query(
        `
          SELECT l."deviceId"
          FROM device_locations l
          JOIN devices d ON d.id = l."deviceId"
          WHERE l."userId" = $1
          ORDER BY l."recordedAt" DESC
          LIMIT 1
        `,
        [userId],
      );
      targetDeviceId = latestDevice.rows[0]?.deviceId || '';
    }

    if (!targetDeviceId) {
      return res.json({
        case: mapMobileRecoveryCase(recoveryCase),
        lastLocation: null,
        route: [],
      });
    }

    const [locationResult, routeResult] = await Promise.all([
      pool.query(
        `
          SELECT
            lat AS latitude,
            lng AS longitude,
            accuracy,
            "recordedAt" AS "updatedAt"
          FROM device_locations
          WHERE "userId" = $1 AND "deviceId" = $2
          ORDER BY "recordedAt" DESC
          LIMIT 1
        `,
        [userId, targetDeviceId],
      ),
      pool.query(
        `
          SELECT
            lat AS latitude,
            lng AS longitude,
            accuracy,
            "recordedAt" AS "updatedAt"
          FROM device_locations
          WHERE "userId" = $1 AND "deviceId" = $2
          ORDER BY "recordedAt" DESC
          LIMIT 25
        `,
        [userId, targetDeviceId],
      ),
    ]);

    res.json({
      case: mapMobileRecoveryCase(recoveryCase),
      lastLocation: mapMobileLocation(locationResult.rows[0]),
      route: routeResult.rows
        .slice()
        .reverse()
        .map(mapMobileLocation)
        .filter(Boolean),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/mobile/family', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    const result = await pool.query(
      `
        SELECT id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"
        FROM family_contacts
        WHERE user_id = $1
        ORDER BY created_at DESC
      `,
      [userId],
    );
    res.json({members: result.rows});
  } catch (error) {
    next(error);
  }
});

router.post('/mobile/family/invite', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();
    const role =
      String(req.body?.role || 'trusted_contact').trim() || 'trusted_contact';

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res
        .status(400)
        .json({error: 'Valid contact name and email are required'});
    }

    await ensureMobileTables();
    const existing = await pool.query(
      'SELECT id FROM family_contacts WHERE user_id = $1 AND lower(email) = lower($2) LIMIT 1',
      [userId, email],
    );
    if (existing.rows[0]) {
      return res
        .status(409)
        .json({error: 'This email is already in your family plan'});
    }
    const result = await pool.query(
      `
        INSERT INTO family_contacts (user_id, name, email, role, status, can_recover)
        VALUES ($1, $2, $3, $4, 'pending', false)
        RETURNING id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"
      `,
      [userId, name, email, role],
    );
    await logMobileActivity(
      userId,
      'family',
      'Family invite sent',
      `Invite sent to ${email}.`,
    );
    res.json({ok: true, member: result.rows[0]});
  } catch (error) {
    next(error);
  }
});

router.patch(
  '/mobile/family/:memberId',
  requireAuth,
  async (req, res, next) => {
    try {
      const userId = getUserId(req);
      const role = String(req.body?.role || '').trim();
      const canRecover = req.body?.canRecover;
      const allowedRoles = new Set([
        'admin',
        'member',
        'viewer',
        'trusted_contact',
      ]);
      if (role && !allowedRoles.has(role))
        return res.status(400).json({error: 'Invalid family role'});
      await ensureMobileTables();
      const result = await pool.query(
        `UPDATE family_contacts SET role = COALESCE(NULLIF($3, ''), role), can_recover = COALESCE($4::boolean, can_recover)
       WHERE id = $1 AND user_id = $2
       RETURNING id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"`,
        [
          req.params.memberId,
          userId,
          role,
          typeof canRecover === 'boolean' ? canRecover : null,
        ],
      );
      if (!result.rows[0])
        return res.status(404).json({error: 'Family member not found'});
      await logMobileActivity(
        userId,
        'family',
        'Family member updated',
        `${result.rows[0].email} permissions were updated.`,
      );
      return res.json({ok: true, member: result.rows[0]});
    } catch (error) {
      return next(error);
    }
  },
);

router.post(
  '/mobile/family/:memberId/resend',
  requireAuth,
  async (req, res, next) => {
    try {
      const userId = getUserId(req);
      await ensureMobileTables();
      const result = await pool.query(
        `SELECT id, name, email, role, status, can_recover AS "canRecover", created_at AS "createdAt"
       FROM family_contacts WHERE id = $1 AND user_id = $2`,
        [req.params.memberId, userId],
      );
      const member = result.rows[0];
      if (!member)
        return res.status(404).json({error: 'Family invitation not found'});
      if (String(member.status).toLowerCase() !== 'pending')
        return res
          .status(409)
          .json({error: 'Only pending invitations can be resent'});
      await logMobileActivity(
        userId,
        'family',
        'Family invite resent',
        `Invitation resent to ${member.email}.`,
      );
      return res.json({ok: true, member, delivery: 'queued'});
    } catch (error) {
      return next(error);
    }
  },
);

router.post(
  '/mobile/family/:memberId/notify',
  requireAuth,
  async (req, res, next) => {
    try {
      const userId = getUserId(req);
      await ensureMobileTables();
      const result = await pool.query(
        'SELECT id, name, email, status FROM family_contacts WHERE id = $1 AND user_id = $2',
        [req.params.memberId, userId],
      );
      const member = result.rows[0];
      if (!member)
        return res.status(404).json({error: 'Family member not found'});
      await logMobileActivity(
        userId,
        'family',
        'Family notification queued',
        `A secure family notification was queued for ${member.email}.`,
      );
      return res.json({ok: true, memberId: member.id, delivery: 'queued'});
    } catch (error) {
      return next(error);
    }
  },
);

router.delete(
  '/mobile/family/:memberId',
  requireAuth,
  async (req, res, next) => {
    try {
      const userId = getUserId(req);
      await ensureMobileTables();
      const result = await pool.query(
        `DELETE FROM family_contacts WHERE id = $1 AND user_id = $2 RETURNING id, name, email, role, status`,
        [req.params.memberId, userId],
      );
      const member = result.rows[0];
      if (!member)
        return res.status(404).json({error: 'Family member not found'});
      await logMobileActivity(
        userId,
        'family',
        member.status === 'pending'
          ? 'Family invitation cancelled'
          : 'Family member removed',
        `${member.email} was removed from the family plan.`,
      );
      return res.json({ok: true, member});
    } catch (error) {
      return next(error);
    }
  },
);

function activityCategory(value) {
  const text = String(value || '').toLowerCase();
  if (/security|threat|lock|wipe|sim|tamper|login_failed/.test(text))
    return 'Security';
  if (/device|location|heartbeat|command|storage/.test(text)) return 'Devices';
  if (/backup|restore|snapshot/.test(text)) return 'Backup';
  if (/file|document|upload|download/.test(text)) return 'Files';
  if (/family|invite|member|contact/.test(text)) return 'Family';
  if (/support|ticket/.test(text)) return 'Support';
  return 'Account';
}

function activityTitle(value) {
  return String(value || 'Account activity')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase());
}

async function activityRows(sql, params) {
  try {
    return (await pool.query(sql, params)).rows;
  } catch {
    return [];
  }
}

async function buildActivityCenter(userId, query = {}) {
  await ensureMobileTables();
  const [mobile, audits, security, storage, backups, support, recovery] =
    await Promise.all([
      activityRows(
        `SELECT id,type,title,description,severity,created_at AS "createdAt" FROM mobile_activity_logs WHERE user_id=$1`,
        [userId],
      ),
      activityRows(
        `SELECT a.id,a.action,a.severity,a.metadata,a."createdAt",a."deviceId",d.name AS "deviceName",d.os_family AS "osFamily",d.os_version AS "osVersion" FROM device_audit_logs a LEFT JOIN devices d ON d.id=a."deviceId" WHERE a."userId"=$1`,
        [userId],
      ),
      activityRows(
        `SELECT e.id,e.event_type AS action,e.severity,e.metadata,e."createdAt",e."deviceId",d.name AS "deviceName",d.os_family AS "osFamily",d.os_version AS "osVersion" FROM device_security_events e LEFT JOIN devices d ON d.id=e."deviceId" WHERE e."userId"=$1`,
        [userId],
      ),
      activityRows(
        `SELECT e.id,e.data_type AS action,'INFO' AS severity,e.metadata,e."createdAt",e."deviceId",d.name AS "deviceName",d.os_family AS "osFamily",d.os_version AS "osVersion" FROM device_storage_events e LEFT JOIN devices d ON d.id=e."deviceId" WHERE e."userId"=$1`,
        [userId],
      ),
      activityRows(
        `SELECT b.id,b.status,b."createdAt",b."deviceId",b.metadata,d.name AS "deviceName",d.os_family AS "osFamily",d.os_version AS "osVersion" FROM device_backups b LEFT JOIN devices d ON d.id=b."deviceId" WHERE b."userId"=$1`,
        [userId],
      ),
      activityRows(
        `SELECT id,subject,status,created_at AS "createdAt" FROM support_tickets WHERE "userId"=$1`,
        [userId],
      ),
      activityRows(
        `SELECT id,status,case_number AS "caseNumber",created_at AS "createdAt","deviceId" FROM recovery_cases_v2 WHERE "userId"=$1`,
        [userId],
      ),
    ]);
  const events = [
    ...mobile.map(row => ({
      id: `mobile-${row.id}`,
      category: activityCategory(row.type),
      title: row.title,
      description: row.description,
      severity: row.severity,
      createdAt: row.createdAt,
      actor: 'Account',
      device: 'Web / Mobile',
    })),
    ...audits.map(row => ({
      id: `audit-${row.id}`,
      category: activityCategory(row.action),
      title: activityTitle(row.action),
      description: String(
        row.metadata?.description ||
          row.metadata?.reason ||
          'Authenticated device audit event',
      ),
      severity: row.severity,
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      device: row.deviceName || row.deviceId,
      platform: [row.osFamily, row.osVersion].filter(Boolean).join(' '),
    })),
    ...security.map(row => ({
      id: `security-${row.id}`,
      category: 'Security',
      title: activityTitle(row.action),
      description: String(
        row.metadata?.description || 'Device security signal recorded',
      ),
      severity: row.severity,
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      device: row.deviceName || row.deviceId,
      platform: [row.osFamily, row.osVersion].filter(Boolean).join(' '),
    })),
    ...storage.map(row => ({
      id: `storage-${row.id}`,
      category: 'Files',
      title: activityTitle(row.action),
      description: 'Encrypted device storage activity recorded',
      severity: row.severity,
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      device: row.deviceName || row.deviceId,
      platform: [row.osFamily, row.osVersion].filter(Boolean).join(' '),
    })),
    ...backups.map(row => ({
      id: `backup-${row.id}`,
      category: 'Backup',
      title: `Backup ${activityTitle(row.status)}`,
      description: 'Encrypted backup snapshot activity',
      severity:
        String(row.status).toUpperCase() === 'FAILED' ? 'warning' : 'info',
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      device: row.deviceName || row.deviceId,
      platform: [row.osFamily, row.osVersion].filter(Boolean).join(' '),
    })),
    ...support.map(row => ({
      id: `support-${row.id}`,
      category: 'Support',
      title: row.subject,
      description: `Support ticket ${String(row.status).toLowerCase()}`,
      severity: 'info',
      createdAt: row.createdAt,
      actor: 'Account',
    })),
    ...recovery.map(row => ({
      id: `recovery-${row.id}`,
      category: 'Security',
      title: `Recovery Case ${activityTitle(row.status)}`,
      description: row.caseNumber || 'Device recovery activity',
      severity: 'warning',
      createdAt: row.createdAt,
      deviceId: row.deviceId,
      device: row.deviceId,
    })),
  ].filter(event => event.createdAt);
  const from = query.from ? new Date(String(query.from)).getTime() : 0;
  const to = query.to
    ? new Date(String(query.to)).getTime() + 86399999
    : Number.MAX_SAFE_INTEGER;
  const category = String(query.category || 'All Events');
  const search = String(query.search || '')
    .trim()
    .toLowerCase();
  return events
    .filter(event => {
      const time = new Date(event.createdAt).getTime();
      if (time < from || time > to) return false;
      if (category !== 'All Events' && event.category !== category)
        return false;
      return (
        !search ||
        `${event.title} ${event.description} ${event.category} ${
          event.device || ''
        } ${event.actor || ''}`
          .toLowerCase()
          .includes(search)
      );
    })
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    .slice(0, 500);
}

router.get('/mobile/activity-center', requireAuth, async (req, res, next) => {
  try {
    res.json({
      items: await buildActivityCenter(getUserId(req), req.query),
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

router.get(
  '/mobile/activity-center/export',
  requireAuth,
  async (req, res, next) => {
    try {
      const rows = await buildActivityCenter(getUserId(req), req.query);
      const escape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const csv = [
        [
          'Time',
          'Category',
          'Event',
          'Description',
          'Device or User',
          'Severity',
        ],
        ...rows.map(row => [
          row.createdAt,
          row.category,
          row.title,
          row.description,
          row.device || row.actor || '',
          row.severity,
        ]),
      ]
        .map(row => row.map(escape).join(','))
        .join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="isavecloud-activity-${new Date()
          .toISOString()
          .slice(0, 10)}.csv"`,
      );
      res.send(`\uFEFF${csv}`);
    } catch (error) {
      next(error);
    }
  },
);

router.get('/mobile/activity', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    await ensureActivitySchema();
    await seedActivity(userId);
    const result = await pool.query(
      `
        SELECT id, type, title, description, severity, meta, created_at AS "createdAt"
        FROM mobile_activity_logs
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT 100
      `,
      [userId],
    );
    res.json({items: result.rows});
  } catch (error) {
    next(error);
  }
});

// The phone moves a result out of Recovery > Device Triggers into the Activity Log (cleared after its countdown, or dismissed). Only this one entry type can be written
// from the app, the text is length-limited, the entry is the caller's own, and a repeat of the same clientKey is a no-op.
router.post('/mobile/activity', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const title = String(req.body?.title || '').trim().slice(0, 120);
    const description = String(req.body?.description || '').trim().slice(0, 1000);
    const severity = req.body?.severity === 'warning' ? 'warning' : 'info';
    const clientKey = String(req.body?.clientKey || '').trim().slice(0, 120);
    if (!title || !description || !clientKey) {
      return res.status(400).json({error: 'A title, a description and a clientKey are required.'});
    }
    // The columns of the "Triggered Actions" table (Type / Action / File Transfer), validated so the table can trust them.
    let meta = null;
    if (req.body?.trigger !== undefined) {
      const trigger = req.body.trigger;
      const clean = value => String(value ?? '').trim().slice(0, 80);
      if (!trigger || typeof trigger !== 'object' || !clean(trigger.type) || !['Performed', 'In-Queue', 'Initiated', 'Failed'].includes(trigger.action)) {
        return res.status(400).json({error: 'trigger needs a type and a valid action.'});
      }
      meta = {kind: 'trigger', type: clean(trigger.type), action: trigger.action, purpose: clean(trigger.purpose), device: clean(trigger.device)};
    }
    // When it happened, not when it was filed: accepted only if it is a real time in the last 30 days and not in the future.
    const asked = new Date(req.body?.occurredAt);
    const now = Date.now();
    const occurredAt = Number.isFinite(asked.getTime()) && asked.getTime() <= now + 60000 && asked.getTime() >= now - 30 * 86400000 ? asked : new Date(now);
    await ensureMobileTables();
    await ensureActivitySchema();
    const result = await pool.query(
      `
        INSERT INTO mobile_activity_logs (user_id, type, title, description, severity, created_at, client_key, meta)
        VALUES ($1, 'trigger', $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (user_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
        RETURNING id
      `,
      [userId, title, description, severity, occurredAt, clientKey, meta ? JSON.stringify(meta) : null],
    );
    res.status(result.rowCount ? 201 : 200).json({recorded: result.rowCount > 0});
  } catch (error) {
    next(error);
  }
});

router.get('/mobile/settings', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    const result = await pool.query(
      'SELECT * FROM mobile_user_settings WHERE user_id = $1',
      [userId],
    );
    if (!result.rows[0]) {
      const created = await pool.query(
        'INSERT INTO mobile_user_settings (user_id) VALUES ($1) RETURNING *',
        [userId],
      );
      return res.json({settings: mapSettings(created.rows[0])});
    }
    res.json({settings: mapSettings(result.rows[0])});
  } catch (error) {
    next(error);
  }
});

router.patch('/mobile/settings', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const settings = {
      biometric: Boolean(req.body?.biometric),
      lostModeAlerts: Boolean(req.body?.lostModeAlerts),
      locationHeartbeat: Boolean(req.body?.locationHeartbeat),
      trustedContactAlerts: Boolean(req.body?.trustedContactAlerts),
      evidenceAutoBackup: Boolean(req.body?.evidenceAutoBackup),
      twoFactor: Boolean(req.body?.twoFactor),
      notificationAccount: normalizeNotificationChannel(
        req.body?.notificationAccount,
        'EMAIL_PUSH',
      ),
      notificationDevices: normalizeNotificationChannel(
        req.body?.notificationDevices,
        'EMAIL_PUSH',
      ),
      notificationRecovery: normalizeNotificationChannel(
        req.body?.notificationRecovery,
        'EMAIL_PUSH',
      ),
      notificationBackup: normalizeNotificationChannel(
        req.body?.notificationBackup,
        'PUSH',
      ),
      notificationMarketing: normalizeNotificationChannel(
        req.body?.notificationMarketing,
        'EMAIL',
      ),
    };

    await ensureMobileTables();
    const result = await pool.query(
      `
        INSERT INTO mobile_user_settings (
          user_id, biometric, lost_mode_alerts, location_heartbeat,
          trusted_contact_alerts, evidence_auto_backup, two_factor,
          notification_account, notification_devices, notification_recovery,
          notification_backup, notification_marketing
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT (user_id) DO UPDATE SET
          biometric = EXCLUDED.biometric,
          lost_mode_alerts = EXCLUDED.lost_mode_alerts,
          location_heartbeat = EXCLUDED.location_heartbeat,
          trusted_contact_alerts = EXCLUDED.trusted_contact_alerts,
          evidence_auto_backup = EXCLUDED.evidence_auto_backup,
          two_factor = EXCLUDED.two_factor,
          notification_account = EXCLUDED.notification_account,
          notification_devices = EXCLUDED.notification_devices,
          notification_recovery = EXCLUDED.notification_recovery,
          notification_backup = EXCLUDED.notification_backup,
          notification_marketing = EXCLUDED.notification_marketing,
          updated_at = now()
        RETURNING *
      `,
      [
        userId,
        settings.biometric,
        settings.lostModeAlerts,
        settings.locationHeartbeat,
        settings.trustedContactAlerts,
        settings.evidenceAutoBackup,
        settings.twoFactor,
        settings.notificationAccount,
        settings.notificationDevices,
        settings.notificationRecovery,
        settings.notificationBackup,
        settings.notificationMarketing,
      ],
    );
    await logMobileActivity(
      userId,
      'settings',
      'Settings updated',
      'Mobile preference controls were updated.',
    );
    res.json({ok: true, settings: mapSettings(result.rows[0])});
  } catch (error) {
    next(error);
  }
});

router.patch('/account/preferences', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const appearance = normalizeAppearance(req.body?.appearance);
    const language = normalizeLanguage(req.body?.language);
    await ensureMobileTables();
    const result = await pool.query(
      `INSERT INTO mobile_user_settings (user_id, appearance_mode, language_code)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         appearance_mode = EXCLUDED.appearance_mode,
         language_code = EXCLUDED.language_code,
         updated_at = now()
       RETURNING *`,
      [userId, appearance, language],
    );
    await logMobileActivity(
      userId,
      'settings',
      'Display preferences updated',
      `Appearance set to ${appearance}; language set to ${language}.`,
    );
    res.json({
      ok: true,
      preferences: {
        appearance: normalizeAppearance(result.rows[0].appearance_mode),
        language: normalizeLanguage(result.rows[0].language_code),
      },
    });
  } catch (error) {
    next(error);
  }
});

function profileUserCode(userId) {
  const value = String(userId || 'USER')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase()
    .padEnd(12, '0');
  return `ISC-U-${value.slice(0, 4)}-${value.slice(4, 8)}-${value.slice(
    8,
    12,
  )}`;
}

function parseProfileSession(userAgent) {
  const agent = String(userAgent || '');
  const browser = /Edg\//i.test(agent)
    ? 'Edge'
    : /Chrome\//i.test(agent)
    ? 'Chrome'
    : /Firefox\//i.test(agent)
    ? 'Firefox'
    : /Safari\//i.test(agent)
    ? 'Safari'
    : 'Browser';
  const operatingSystem = /Windows/i.test(agent)
    ? 'Windows'
    : /Mac OS|Macintosh/i.test(agent)
    ? 'macOS'
    : /Android/i.test(agent)
    ? 'Android'
    : /iPhone|iPad/i.test(agent)
    ? 'iOS'
    : /Linux/i.test(agent)
    ? 'Linux'
    : 'Unknown OS';
  const deviceName = /iPhone/i.test(agent)
    ? 'iPhone'
    : /iPad/i.test(agent)
    ? 'iPad'
    : /Android/i.test(agent)
    ? 'Android Device'
    : operatingSystem === 'macOS'
    ? 'Mac'
    : operatingSystem === 'Windows'
    ? 'Windows PC'
    : 'Current Device';
  return {browser, operatingSystem, deviceName};
}

router.get('/account/profile-summary', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    const [
      profileRows,
      settingsRows,
      sessionRows,
      secureRows,
      ledgerRows,
      deviceRows,
    ] = await Promise.all([
      safeAccountRows(
        `SELECT id::text AS id, email, COALESCE(full_name, name, email) AS "fullName",
                  avatar_url AS "avatarUrl", COALESCE(email_verified, true) AS verified,
                  COALESCE(plan_id, plan, 'free') AS plan,
                  COALESCE(storage_limit_gb, 3) AS "storageLimitGb"
           FROM users WHERE id::text=$1 AND account_deleted_at IS NULL`,
        [userId],
      ),
      safeAccountRows('SELECT * FROM mobile_user_settings WHERE user_id=$1', [
        userId,
      ]),
      safeAccountRows(
        `SELECT id, user_agent AS "userAgent", ip_address AS "ipAddress",
                  last_used_at AS "lastSeenAt", created_at AS "createdAt"
           FROM auth_sessions
           WHERE "userId"=$1 AND revoked_at IS NULL AND expires_at>NOW()
           ORDER BY CASE WHEN id=$2 THEN 0 ELSE 1 END, last_used_at DESC
           LIMIT 1`,
        [userId, String(req.auth?.sessionId || '')],
      ),
      safeAccountRows(
        `SELECT COALESCE(SUM("sizeBytes"),0)::text AS "usedBytes",
                  COUNT(*) FILTER (WHERE encrypted=true)::int AS encrypted,
                  COUNT(*)::int AS total
           FROM "SecureFile" WHERE "userId"=$1 AND status='ACTIVE'`,
        [userId],
      ),
      safeAccountRows(
        'SELECT used_bytes::text AS "usedBytes", reserved_bytes::text AS "reservedBytes" FROM backup_storage_ledgers WHERE user_id=$1',
        [userId],
      ),
      safeAccountRows(
        `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status<>'COMPROMISED')::int AS protected
           FROM devices WHERE "userId"=$1`,
        [userId],
      ),
    ]);
    const profile = profileRows[0];
    if (!profile) return res.status(404).json({error: 'Account not found'});
    const preferences = settingsRows[0] || {};
    const session = sessionRows[0] || null;
    const secure = secureRows[0] || {};
    const ledger = ledgerRows[0] || {};
    const devices = deviceRows[0] || {};
    const secureUsed = Number(secure.usedBytes || 0);
    const backupUsed = Number(ledger.usedBytes || 0);
    const reservedBytes = Number(ledger.reservedBytes || 0);
    const totalBytes = Number(profile.storageLimitGb || 3) * 1024 ** 3;
    const twoFactor = Boolean(preferences.two_factor);
    const biometric = Boolean(preferences.biometric);
    const fullyEncrypted =
      !Number(secure.total || 0) ||
      Number(secure.encrypted || 0) === Number(secure.total || 0);
    const securityScore = Math.min(
      100,
      (profile.verified ? 20 : 0) +
        (twoFactor ? 25 : 0) +
        (biometric ? 20 : 0) +
        (session ? 15 : 0) +
        (Number(devices.protected || 0) > 0 ? 10 : 0) +
        (fullyEncrypted ? 10 : 0),
    );
    const sessionAgent = parseProfileSession(session?.userAgent);
    res.json({
      id: profile.id,
      userCode: profileUserCode(profile.id),
      fullName: profile.fullName,
      email: profile.email,
      initials: String(profile.fullName || 'IS')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0])
        .join('')
        .toUpperCase(),
      avatarUrl: profile.avatarUrl,
      verified: Boolean(profile.verified),
      planName: String(profile.plan || 'free'),
      accountType: 'PERSONAL',
      storage: {usedBytes: secureUsed + backupUsed, totalBytes, reservedBytes},
      security: {
        score: securityScore,
        mfaEnabled: twoFactor,
        passkeyEnabled: false,
        biometricEnabled: biometric,
      },
      protectedDevices: Number(devices.protected || 0),
      currentSession: {
        id: session?.id || 'unknown',
        ...sessionAgent,
        location: session?.ipAddress
          ? `IP ${session.ipAddress}`
          : 'Protected location',
        verified: Boolean(session),
        lastSeenAt: session?.lastSeenAt || new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/account/profile', requireAuth, async (req, res, next) => {
  try {
    await ensureMobileTables();
    const result = await pool.query(
      `SELECT id::text AS id, email, COALESCE(full_name, name, email) AS "fullName",
              COALESCE(country, 'United States') AS country, avatar_url AS "avatarUrl",
              COALESCE(email_verified, true) AS "emailVerified", "createdAt",
              COALESCE(plan_id, plan, 'free') AS plan
       FROM users WHERE id::text = $1 AND account_deleted_at IS NULL`,
      [getUserId(req)],
    );
    if (!result.rows[0])
      return res.status(404).json({error: 'Account not found'});
    res.json({profile: result.rows[0]});
  } catch (error) {
    next(error);
  }
});

router.patch('/account/profile', requireAuth, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const fullName = String(req.body?.fullName || '').trim();
    const country = String(req.body?.country || '').trim();
    const avatarUrl =
      req.body?.avatarUrl == null ? null : String(req.body.avatarUrl);
    if (fullName.length < 2 || fullName.length > 100) {
      return res
        .status(400)
        .json({error: 'Full name must be between 2 and 100 characters'});
    }
    if (country.length < 2 || country.length > 80) {
      return res
        .status(400)
        .json({error: 'Country must be between 2 and 80 characters'});
    }
    if (
      avatarUrl &&
      (!avatarUrl.startsWith('data:image/') || avatarUrl.length > 700000)
    ) {
      return res
        .status(400)
        .json({error: 'Avatar must be an image smaller than 500 KB'});
    }
    await ensureMobileTables();
    const result = await pool.query(
      `UPDATE users SET full_name = $1, country = $2, avatar_url = $3
       WHERE id::text = $4 AND account_deleted_at IS NULL
       RETURNING id::text AS id, email, full_name AS "fullName", country,
                 avatar_url AS "avatarUrl", COALESCE(email_verified, true) AS "emailVerified",
                 "createdAt", COALESCE(plan_id, plan, 'free') AS plan`,
      [fullName, country, avatarUrl, userId],
    );
    if (!result.rows[0])
      return res.status(404).json({error: 'Account not found'});
    await logMobileActivity(
      userId,
      'account',
      'Profile updated',
      'Account profile information was updated.',
    );
    res.json({profile: result.rows[0]});
  } catch (error) {
    next(error);
  }
});

router.get('/account/export', requireAuth, requireSensitiveAction('account.export'), async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    const [
      profile,
      settings,
      sessions,
      devices,
      backups,
      recoveryCases,
      secureFiles,
      activity,
    ] = await Promise.all([
      safeAccountRows(
        `SELECT id::text AS id, email, COALESCE(full_name, name, email) AS "fullName", country, role, "createdAt", COALESCE(plan_id, plan, 'free') AS plan FROM users WHERE id::text=$1`,
        [userId],
      ),
      safeAccountRows('SELECT * FROM mobile_user_settings WHERE user_id=$1', [
        userId,
      ]),
      safeAccountRows(
        `SELECT id, created_at AS "createdAt", last_used_at AS "lastUsedAt", expires_at AS "expiresAt", user_agent AS "userAgent", ip_address AS "ipAddress" FROM auth_sessions WHERE "userId"=$1`,
        [userId],
      ),
      safeAccountRows(
        `SELECT id, name, type, model, status, "createdAt", "updatedAt" FROM devices WHERE "userId"=$1`,
        [userId],
      ),
      safeAccountRows(
        `SELECT id, "deviceId", status, "createdAt", "completedAt", "sizeBytes" FROM "DeviceBackup" WHERE "userId"=$1`,
        [userId],
      ),
      safeAccountRows(
        `SELECT id, status, "deviceId", "createdAt" FROM "RecoveryCase" WHERE "userId"=$1`,
        [userId],
      ),
      safeAccountRows(
        'SELECT id, name, category, mime_type AS "mimeType", size_bytes AS "sizeBytes", created_at AS "createdAt" FROM secure_files WHERE user_id=$1',
        [userId],
      ),
      safeAccountRows(
        'SELECT type, title, description, severity, created_at AS "createdAt" FROM mobile_activity_logs WHERE user_id=$1 ORDER BY created_at DESC',
        [userId],
      ),
    ]);
    const exportedAt = new Date().toISOString();
    await logMobileActivity(
      userId,
      'privacy',
      'Account data exported',
      'A portable account data export was generated.',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="isavecloud-account-${userId}.json"`,
    );
    res.json({
      version: 1,
      exportedAt,
      profile: profile[0] || null,
      settings: settings[0] || null,
      sessions,
      devices,
      backups,
      recoveryCases,
      secureFiles,
      activity,
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/account/sessions', requireAuth, requireSensitiveAction('account.sessions.revoke-others'), async (req, res, next) => {
  try {
    const userId = getUserId(req);
    await ensureMobileTables();
    const currentSessionId = String(req.auth?.sessionId || '');
    const result = await pool.query(
      `UPDATE auth_sessions SET revoked_at=NOW()
       WHERE "userId"=$1 AND revoked_at IS NULL AND ($2='' OR id<>$2)`,
      [userId, currentSessionId],
    );
    await logMobileActivity(
      userId,
      'security',
      'Other sessions signed out',
      `${result.rowCount} session(s) were revoked.`,
    );
    res.json({ok: true, revoked: result.rowCount});
  } catch (error) {
    next(error);
  }
});

router.delete('/account', requireAuth, requireSensitiveAction('account.delete'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    if (userId === 'local-demo-user')
      return res
        .status(403)
        .json({error: 'The demo account cannot be deleted'});
    if (String(req.body?.confirmation || '') !== 'DELETE') {
      return res
        .status(400)
        .json({error: 'Type DELETE to confirm account deletion'});
    }
    await ensureMobileTables();
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE users SET
         email = 'deleted+' || id::text || '+' || floor(extract(epoch from now()))::text || '@deleted.isavecloud.local',
         full_name = 'Deleted Account', name = 'Deleted Account', country = NULL, avatar_url = NULL,
         password_hash = 'ACCOUNT_DELETED', subscription_status = 'deleted', account_deleted_at = NOW()
       WHERE id::text=$1 AND account_deleted_at IS NULL RETURNING id`,
      [userId],
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({error: 'Account not found'});
    }
    await client.query(
      `UPDATE auth_sessions SET revoked_at=NOW() WHERE "userId"=$1`,
      [userId],
    );
    // R8.3: registration locations are erased with the account, except any under legal hold (kept until the hold is released).
    await require('../services/registration-location').eraseForUser(client, String(userId));
    // R8.4: the account's owner photos are erased with it (those under an open case/dispute hold stay until the hold ends).
    await require('../idrims/photo-policy').cleanupOwnerPhotos(client, String(userId));
    await client.query('COMMIT');
    res.json({ok: true, deleted: true});
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

const SUPPORT_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/support-tickets',
);
const SUPPORT_ATTACHMENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
]);

function mapSupportTicket(row) {
  return {
    id: row.id,
    subject: row.subject,
    message: row.message,
    priority: row.priority,
    status: row.status,
    attachmentCount: Number(row.attachmentCount || 0),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function decodeSupportAttachments(input) {
  const files = Array.isArray(input) ? input : [];
  if (files.length > 5) throw new Error('Attach no more than 5 files');
  let totalBytes = 0;
  return files.map(file => {
    const name = path.basename(String(file?.name || 'attachment'));
    const mimeType = String(file?.type || '').toLowerCase();
    if (!SUPPORT_ATTACHMENT_TYPES.has(mimeType)) {
      throw new Error('Attachments must be JPG, PNG, PDF, TXT, or ZIP files');
    }
    const encoded = String(file?.data || '').replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(encoded, 'base64');
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
      throw new Error('Each attachment must be between 1 byte and 5 MB');
    }
    totalBytes += buffer.length;
    if (totalBytes > 25 * 1024 * 1024) {
      throw new Error('Total attachment size cannot exceed 25 MB');
    }
    return {name, mimeType, buffer};
  });
}

router.get('/mobile/support', requireAuth, async (_req, res) => {
  // The support address is an organisation setting; fall back to the default if it cannot be read.
  let email = 'support@isavecloud.com';
  try {
    const row = await pool.query(`SELECT value->'general'->>'supportEmail' AS email FROM operations_settings WHERE key='system_settings'`);
    if (row.rows[0]?.email) email = row.rows[0].email;
  } catch {
    // keep the default
  }
  res.json({
    responseTime: 'Under 4 hours',
    priority: 'Standard',
    phone: '+1 (415) 123-4567',
    email,
    liveSupportAvailable: true,
  });
});

router.get('/mobile/support/status', requireAuth, async (_req, res) => {
  const checkedAt = new Date().toISOString();
  try {
    await pool.query('SELECT 1');
    res.json({
      ok: true,
      checkedAt,
      services: [
        {
          id: 'authentication',
          name: 'Authentication Service',
          status: 'operational',
        },
        {id: 'backup', name: 'Backup Service', status: 'operational'},
        {id: 'recovery', name: 'Recovery Service', status: 'operational'},
        {id: 'files', name: 'File Storage', status: 'operational'},
      ],
    });
  } catch {
    res.status(503).json({ok: false, checkedAt, services: []});
  }
});

router.get('/mobile/support/tickets', requireAuth, async (req, res, next) => {
  try {
    await ensureMobileTables();
    const result = await pool.query(
      `SELECT t.id, t.subject, t.message, t.priority, t.status,
              t.created_at AS "createdAt", t.updated_at AS "updatedAt",
              COUNT(a.id)::int AS "attachmentCount"
       FROM support_tickets t
       LEFT JOIN support_ticket_attachments a ON a.ticket_id=t.id AND a.user_id=t.user_id
       WHERE t.user_id=$1
       GROUP BY t.id
       ORDER BY t.updated_at DESC
       LIMIT 100`,
      [getUserId(req)],
    );
    res.json({tickets: result.rows.map(mapSupportTicket)});
  } catch (error) {
    next(error);
  }
});

router.get(
  '/mobile/support/tickets/:ticketId',
  requireAuth,
  async (req, res, next) => {
    try {
      await ensureMobileTables();
      const userId = getUserId(req);
      const ticketResult = await pool.query(
        `SELECT id, subject, message, priority, status,
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM support_tickets WHERE id=$1 AND user_id=$2`,
        [String(req.params.ticketId), userId],
      );
      if (!ticketResult.rows[0]) {
        return res.status(404).json({error: 'Support request not found'});
      }
      const attachments = await pool.query(
        `SELECT id, original_name AS name, mime_type AS type,
                size_bytes AS size, created_at AS "createdAt"
         FROM support_ticket_attachments
         WHERE ticket_id=$1 AND user_id=$2 ORDER BY created_at`,
        [String(req.params.ticketId), userId],
      );
      res.json({
        ticket: {
          ...mapSupportTicket({
            ...ticketResult.rows[0],
            attachmentCount: attachments.rowCount,
          }),
          attachments: attachments.rows,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.get(
  '/mobile/support/tickets/:ticketId/attachments/:attachmentId',
  requireAuth,
  async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT original_name, mime_type, storage_path
         FROM support_ticket_attachments
         WHERE id=$1 AND ticket_id=$2 AND user_id=$3`,
        [
          String(req.params.attachmentId),
          String(req.params.ticketId),
          getUserId(req),
        ],
      );
      const attachment = result.rows[0];
      if (!attachment)
        return res.status(404).json({error: 'Attachment not found'});
      res.type(attachment.mime_type);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${String(attachment.original_name).replace(
          /["\r\n]/g,
          '',
        )}"`,
      );
      res.sendFile(path.resolve(attachment.storage_path));
    } catch (error) {
      next(error);
    }
  },
);

router.post('/mobile/support/tickets', requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  const writtenFiles = [];
  try {
    const userId = getUserId(req);
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    const priority = String(req.body?.priority || 'normal')
      .trim()
      .toLowerCase();
    if (subject.length < 3 || subject.length > 150) {
      return res.status(400).json({error: 'Select a valid support subject'});
    }
    if (message.length < 10 || message.length > 10000) {
      return res
        .status(400)
        .json({error: 'Details must be between 10 and 10,000 characters'});
    }
    if (!['low', 'normal', 'high', 'urgent'].includes(priority)) {
      return res.status(400).json({error: 'Invalid support priority'});
    }
    const attachments = decodeSupportAttachments(req.body?.attachments);
    await ensureMobileTables();
    await fs.mkdir(SUPPORT_STORAGE_ROOT, {recursive: true});
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO support_tickets (user_id, subject, message, priority, status)
       VALUES ($1, $2, $3, $4, 'open')
       RETURNING id, subject, message, priority, status,
                 created_at AS "createdAt", updated_at AS "updatedAt"`,
      [userId, subject, message, priority],
    );
    const ticket = result.rows[0];
    for (const attachment of attachments) {
      const id = crypto.randomUUID();
      const extension = path
        .extname(attachment.name)
        .slice(0, 12)
        .toLowerCase();
      const storagePath = path.join(SUPPORT_STORAGE_ROOT, `${id}${extension}`);
      await fs.writeFile(storagePath, attachment.buffer, {flag: 'wx'});
      writtenFiles.push(storagePath);
      await client.query(
        `INSERT INTO support_ticket_attachments
          (id, ticket_id, user_id, original_name, mime_type, size_bytes, storage_path)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          ticket.id,
          userId,
          attachment.name,
          attachment.mimeType,
          attachment.buffer.length,
          storagePath,
        ],
      );
    }
    await client.query('COMMIT');
    await logMobileActivity(
      userId,
      'support',
      'Support ticket created',
      subject,
    );
    res.status(201).json({
      ok: true,
      ticket: mapSupportTicket({
        ...ticket,
        attachmentCount: attachments.length,
      }),
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    await Promise.all(
      writtenFiles.map(file => fs.unlink(file).catch(() => {})),
    );
    if (
      error instanceof Error &&
      /Attach|attachment|files|MB|JPG/.test(error.message)
    ) {
      return res.status(400).json({error: error.message});
    }
    next(error);
  } finally {
    client.release();
  }
});

module.exports = router;

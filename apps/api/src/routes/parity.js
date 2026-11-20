const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const {Router} = require('express');
const multer = require('multer');
const {pool} = require('../db');
const {requireAuth} = require('../middleware/auth');
const {ensureOnce} = require('../lib/schema-once');
const quota = require('../services/backup-quota');
const {publishUserEvent} = require('./events');

const router = Router();
const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 25 * 1024 * 1024, files: 1}});
const BACKUP_CHUNK_ROOT = process.env.BACKUP_CHUNK_ROOT || path.resolve(process.cwd(), 'storage', 'backup-chunks');

router.use(requireAuth);

function ensureParitySchema() {
  return ensureOnce('parity-schema', ensureParitySchemaDdl);
}

async function ensureParitySchemaDdl(pool) {
  await pool.query(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS registration_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS mobile_number TEXT,
      ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS avatar_url TEXT;

    CREATE TABLE IF NOT EXISTS mobile_audit_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      occurred_at TIMESTAMP(3) NOT NULL,
      received_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
      source_event_id TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_mobile_audit_source_event
      ON mobile_audit_events(user_id, source_event_id)
      WHERE source_event_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS backup_chunks (
      id TEXT PRIMARY KEY,
      backup_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
      chunk_index INTEGER NOT NULL,
      total_chunks INTEGER NOT NULL,
      checksum TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      uploaded_at TIMESTAMP(3) NOT NULL DEFAULT NOW(),
      UNIQUE(backup_id, chunk_index)
    );
  `);
}

function serializeRegistrationProfile(row) {
  const profile = row.registration_profile || {};
  return {
    firstName: String(profile.firstName || '').trim(),
    middleName: profile.middleName || null,
    lastName: String(profile.lastName || '').trim(),
    displayName: profile.displayName || row.fullName || null,
    dateOfBirth: profile.dateOfBirth || null,
    country: profile.country || row.country || null,
    stateOrProvince: profile.stateOrProvince || profile.stateProvince || null,
    city: profile.city || null,
    preferredLanguage: profile.preferredLanguage || null,
    timeZone: profile.timeZone || null,
    mobileNumber: row.mobile_number || null,
    secondaryEmail: profile.secondaryEmail || null,
    avatarUrl: row.avatar_url || profile.avatarUrl || null,
    emailVerified: Boolean(row.email_verified),
    phoneVerified: Boolean(row.phone_verified),
  };
}

router.get('/account/registration-profile', async (req, res, next) => {
  try {
    await ensureParitySchema();
    const result = await pool.query(
      `SELECT registration_profile, mobile_number, avatar_url, email_verified, phone_verified,
              COALESCE(full_name, name, email) AS "fullName", country
       FROM users WHERE id::text = $1 AND account_deleted_at IS NULL`,
      [String(req.auth.userId)],
    );
    if (!result.rowCount) return res.status(404).json({error: 'Registration profile not found.'});
    res.json(serializeRegistrationProfile(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

router.patch('/account/registration-profile', async (req, res, next) => {
  try {
    await ensureParitySchema();
    const allowed = [
      'firstName', 'middleName', 'lastName', 'displayName', 'dateOfBirth', 'country',
      'stateOrProvince', 'city', 'preferredLanguage', 'timeZone', 'secondaryEmail', 'avatarUrl',
    ];
    const updates = {};
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) updates[key] = req.body[key] || null;
    }
    const fullName = [updates.firstName, updates.lastName].filter(Boolean).join(' ') || null;
    const result = await pool.query(
      `UPDATE users SET
         registration_profile = COALESCE(registration_profile, '{}'::jsonb) || $1::jsonb,
         mobile_number = COALESCE($2, mobile_number),
         avatar_url = COALESCE($3, avatar_url),
         country = COALESCE($4, country),
         full_name = COALESCE($5, full_name)
       WHERE id::text = $6 AND account_deleted_at IS NULL
       RETURNING registration_profile, mobile_number, avatar_url, email_verified, phone_verified,
                 COALESCE(full_name, name, email) AS "fullName", country`,
      [
        JSON.stringify(updates),
        req.body?.mobileNumber ?? null,
        req.body?.avatarUrl ?? null,
        req.body?.country ?? null,
        fullName,
        String(req.auth.userId),
      ],
    );
    if (!result.rowCount) return res.status(404).json({error: 'Registration profile not found.'});
    publishUserEvent(req.auth.userId, 'profile.updated', {});
    res.json(serializeRegistrationProfile(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

router.post('/mobile-audit-events', async (req, res, next) => {
  try {
    await ensureParitySchema();
    const action = String(req.body?.action || '').trim();
    const occurredAt = String(req.body?.occurredAt || '').trim();
    const sourceEventId = String(req.body?.sourceEventId || '').trim() || null;
    if (!action || !occurredAt || Number.isNaN(Date.parse(occurredAt))) {
      return res.status(400).json({error: 'action and a valid occurredAt are required.'});
    }
    if (action.length > 120 || JSON.stringify(req.body?.metadata || {}).length > 16 * 1024) {
      return res.status(413).json({error: 'Audit event is too large.'});
    }
    // An audit event may only reference one of the caller's own devices.
    const auditDeviceId = req.body?.deviceId ? String(req.body.deviceId) : null;
    if (auditDeviceId) {
      const owned = await pool.query('SELECT 1 FROM devices WHERE id = $1 AND "userId" = $2', [auditDeviceId, String(req.auth.userId)]);
      if (!owned.rowCount) return res.status(404).json({error: 'Device not found.'});
    }
    const result = await pool.query(
      `INSERT INTO mobile_audit_events
         (id, user_id, device_id, action, metadata_json, occurred_at, source_event_id)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)
       ON CONFLICT (user_id, source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        crypto.randomUUID(), String(req.auth.userId), req.body?.deviceId || null, action,
        JSON.stringify(req.body?.metadata || {}), occurredAt, sourceEventId,
      ],
    );
    publishUserEvent(req.auth.userId, 'activity.created', {deviceId: req.body?.deviceId || null});
    res.status(result.rowCount ? 201 : 200).json({accepted: true, duplicate: !result.rowCount});
  } catch (error) {
    next(error);
  }
});

router.post('/backups/:backupId/chunks', upload.single('chunk'), async (req, res, next) => {
  try {
    await ensureParitySchema();
    if (!req.file) return res.status(400).json({error: 'Backup chunk is required.'});
    let metadata;
    try {
      metadata = JSON.parse(String(req.body?.metadata || '{}'));
    } catch {
      return res.status(400).json({error: 'Backup chunk metadata is invalid.'});
    }
    const actualChecksum = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    if (actualChecksum !== String(metadata.checksum || '').toLowerCase()) {
      return res.status(400).json({error: 'Backup chunk checksum mismatch.'});
    }
    const backup = await pool.query(
      `SELECT id, "deviceId" FROM device_backups WHERE id = $1 AND "userId" = $2`,
      [req.params.backupId, String(req.auth.userId)],
    );
    if (!backup.rowCount) return res.status(404).json({error: 'Backup not found.'});
    const chunkIndex = Number(metadata.chunkIndex);
    const totalChunks = Number(metadata.totalChunks);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || !Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 100000 || chunkIndex >= totalChunks) {
      return res.status(400).json({error: 'Backup chunk indexes are invalid.'});
    }

    // ---- Storage quota: no byte is accepted without an active reservation made through the quota authority
    // (services/backup-quota.js: entitlement + plan allowance, serialised per user). The first chunk reserves the
    // declared total (metadata.totalBytes) or, if the client did not declare one, an upper bound of chunkSize x totalChunks.
    // Every chunk must then fit inside the reservation.
    const userId = String(req.auth.userId);
    const backupId = String(req.params.backupId);
    // Find-or-create the reservation under a per-backup lock so parallel first chunks cannot each reserve (double-counting
    // the user's quota). The reservation itself is still created by the quota authority, serialised per user.
    let reservation;
    const reserveClient = await pool.connect();
    try {
      await reserveClient.query('BEGIN');
      await reserveClient.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`backup-reserve:${backupId}`]);
      reservation = (await reserveClient.query(
        `SELECT id, bytes FROM storage_reservations WHERE user_id = $1 AND backup_id = $2 AND status = 'ACTIVE' AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1`,
        [userId, backupId],
      ).catch(() => ({rows: []}))).rows[0];
      if (!reservation) {
        const declared = Number(metadata.totalBytes);
        const estimate = Number.isFinite(declared) && declared > 0 ? Math.ceil(declared) : req.file.size * totalChunks;
        try {
          reservation = await quota.reserve({userId, user: req.user, backupId, bytes: estimate});
        } catch (error) {
          await reserveClient.query('ROLLBACK');
          const status = {BACKUP_QUOTA_EXCEEDED: 413, BACKUP_SUBSCRIPTION_REQUIRED: 402}[error.code];
          if (!status) throw error;
          return res.status(status).json({error: error.message, code: error.code});
        }
      }
      await reserveClient.query('COMMIT');
    } catch (error) {
      await reserveClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      reserveClient.release();
    }

    const storageKey = `${userId}/${backupId}/${chunkIndex}.bin`;
    const storagePath = path.join(BACKUP_CHUNK_ROOT, storageKey);
    const client = await pool.connect();
    let wroteFile = false;
    try {
      await client.query('BEGIN');
      // Serialise chunk accounting per backup so concurrent chunks cannot jointly exceed the reservation.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`backup-chunks:${backupId}`]);
      const stored = (await client.query(`SELECT COALESCE(SUM(size_bytes),0)::bigint AS bytes FROM backup_chunks WHERE backup_id = $1 AND chunk_index <> $2`, [backupId, chunkIndex])).rows[0].bytes;
      if (BigInt(stored) + BigInt(req.file.size) > BigInt(reservation.bytes)) {
        await client.query('ROLLBACK');
        return res.status(413).json({error: 'Chunk exceeds the storage reserved for this backup.', code: 'BACKUP_RESERVATION_EXCEEDED'});
      }
      await fs.mkdir(path.dirname(storagePath), {recursive: true});
      await fs.writeFile(storagePath, req.file.buffer);
      wroteFile = true;
      const result = await client.query(
        `INSERT INTO backup_chunks
           (id, backup_id, user_id, device_id, chunk_index, total_chunks, checksum, storage_key, size_bytes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (backup_id, chunk_index) DO UPDATE SET
           checksum = EXCLUDED.checksum, storage_key = EXCLUDED.storage_key,
           size_bytes = EXCLUDED.size_bytes, uploaded_at = NOW()
         RETURNING id`,
        [crypto.randomUUID(), backupId, userId, backup.rows[0].deviceId, chunkIndex, totalChunks, actualChecksum, storageKey, req.file.size],
      );
      await client.query('COMMIT');
      publishUserEvent(req.auth.userId, 'backup.updated', {deviceId: backup.rows[0].deviceId});
      res.status(201).json({id: result.rows[0].id, uploaded: true});
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (wroteFile) await fs.rm(storagePath, {force: true}).catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

module.exports = router;
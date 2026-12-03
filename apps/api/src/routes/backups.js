const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { resolveUserId } = require('../lib/request-user');

const {requireAuth} = require('../middleware/auth');
const {requireRecentAuthentication} = require('../lib/recent-auth');
const {NOT_ON_HOLD_SQL, isOnLegalHold, legalHoldResponse} = require('../lib/legal-hold');
const {createEngine} = require('../automation/user-automation-engine');
const router = Router();
const automationEngine = createEngine({database: pool});

function createId() {
  return crypto.randomUUID();
}

function getUserId(req) {
  return resolveUserId(req);
}

function parseOptionalString(value) {
  if (value === undefined || value === null) {
    return undefined;
  }
  const next = String(value).trim();
  return next.length > 0 ? next : undefined;
}

function parseBoolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function mapBackup(row) {
  return {
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    backupType: row.backupType,
    status: row.status,
    fileKey: row.fileKey || undefined,
    fileUrl: row.fileUrl || undefined,
    sizeBytes: Number(row.sizeBytes || 0),
    encrypted: Boolean(row.encrypted),
    checksum: row.checksum || undefined,
    createdAt: row.createdAt ? row.createdAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : undefined,
    device: row.device || undefined,
  };
}

function mapJob(row) {
  return {
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    backupId: row.backupId || undefined,
    backupType: row.backupType,
    status: row.status,
    progress: Number(row.progress || 0),
    commandId: row.commandId || undefined,
    requestedBy: row.requestedBy || undefined,
    failureReason: row.failureReason || undefined,
    createdAt: row.createdAt ? row.createdAt.toISOString() : null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : undefined,
    completedAt: row.completedAt ? row.completedAt.toISOString() : undefined,
  };
}

async function loadDevice(client, userId, deviceId) {
  const result = await client.query(
    'SELECT * FROM devices WHERE id = $1 AND "userId" = $2 LIMIT 1',
    [deviceId, userId]
  );
  return result.rows[0] || null;
}

async function insertAuditLog(client, input) {
  await client.query(
    `
      INSERT INTO device_audit_logs (
        id, "userId", "deviceId", "commandId", action, severity, metadata, "createdAt"
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
    `,
    [
      createId(),
      input.userId,
      input.deviceId || null,
      input.commandId || null,
      input.action,
      input.severity || 'INFO',
      JSON.stringify(input.metadata || {}),
    ]
  );
}

router.get('/backups', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const deviceId = parseOptionalString(req.query.deviceId);

    const filters = ['b."userId" = $1'];
    const values = [userId];

    if (deviceId) {
      values.push(deviceId);
      filters.push(`b."deviceId" = $${values.length}`);
    }

    const query = `
      SELECT
        b.*,
        json_build_object(
          'id', d.id,
          'name', d.name,
          'type', d.type,
          'model', d.model,
          'status', d.status
        ) AS device
      FROM device_backups b
      LEFT JOIN devices d ON d.id = b."deviceId"
      WHERE ${filters.join(' AND ')}
      ORDER BY b."createdAt" DESC
    `;

    const result = await client.query(query, values);
    res.json(result.rows.map(mapBackup));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load backups' });
  } finally {
    client.release();
  }
});

router.get('/backups/stats', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);

    const [countsResult, sumResult] = await Promise.all([
      client.query(
        `
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
            COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
            COUNT(*) FILTER (WHERE status = 'RUNNING')::int AS running
          FROM device_backups
          WHERE "userId" = $1
        `,
        [userId]
      ),
      client.query(
        'SELECT COALESCE(SUM("sizeBytes"), 0)::bigint AS "totalBytes" FROM device_backups WHERE "userId" = $1',
        [userId]
      ),
    ]);

    const counts = countsResult.rows[0] || { total: 0, completed: 0, failed: 0, running: 0 };
    const totalBytes = Number(sumResult.rows[0]?.totalBytes || 0);

    res.json({
      total: Number(counts.total || 0),
      completed: Number(counts.completed || 0),
      failed: Number(counts.failed || 0),
      running: Number(counts.running || 0),
      totalBytes,
      totalGb: Number((totalBytes / 1024 / 1024 / 1024).toFixed(2)),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load backup stats' });
  } finally {
    client.release();
  }
});

router.get('/backups/jobs', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const result = await client.query(
      'SELECT * FROM backup_jobs WHERE "userId" = $1 ORDER BY "createdAt" DESC',
      [userId]
    );
    res.json(result.rows.map(mapJob));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load backup jobs' });
  } finally {
    client.release();
  }
});

router.get('/backups/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const result = await client.query(
      'SELECT * FROM device_backups WHERE id = $1 AND "userId" = $2 LIMIT 1',
      [req.params.id, userId]
    );

    if (!result.rows[0]) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }

    res.json(mapBackup(result.rows[0]));
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to load backup' });
  } finally {
    client.release();
  }
});

router.post('/backups', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const deviceId = parseOptionalString(req.body?.deviceId);
    const backupType = String(req.body?.backupType || 'INCREMENTAL').trim().toUpperCase();
    const encrypted = parseBoolean(req.body?.encrypted, true);
    const reason = parseOptionalString(req.body?.reason) || 'User requested backup';

    if (!deviceId) {
      res.status(400).json({ error: 'deviceId is required' });
      return;
    }

    if (!['FULL', 'INCREMENTAL', 'EVIDENCE', 'RECOVERY'].includes(backupType)) {
      res.status(400).json({ error: 'backupType must be FULL, INCREMENTAL, EVIDENCE, or RECOVERY' });
      return;
    }

    const device = await loadDevice(client, userId, deviceId);
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    await client.query('BEGIN');

    const backupId = createId();
    const jobId = createId();
    const commandId = createId();

    const backupResult = await client.query(
      `
        INSERT INTO device_backups (
          id, "userId", "deviceId", "backupType", status, encrypted, metadata,
          "sizeBytes", "createdAt", "updatedAt"
        )
        VALUES ($1, $2, $3, $4::"BackupType", 'QUEUED'::"BackupStatus", $5, $6::jsonb, 0, NOW(), NOW())
        RETURNING *
      `,
      [
        backupId,
        userId,
        deviceId,
        backupType,
        encrypted,
        JSON.stringify({ reason, requestedAt: new Date().toISOString() }),
      ]
    );

    const jobResult = await client.query(
      `
        INSERT INTO backup_jobs (
          id, "userId", "deviceId", "backupId", "backupType", status, progress, "requestedBy", "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5::"BackupType", 'QUEUED'::"BackupStatus", 0, 'USER', NOW())
        RETURNING *
      `,
      [jobId, userId, deviceId, backupId, backupType]
    );

    const commandResult = await client.query(
      `
        INSERT INTO device_commands (
          id, "userId", "deviceId", command, status, reason, payload, "issuedAt", "expiresAt"
        )
        VALUES ($1, $2, $3, 'BACKUP_NOW', 'QUEUED', $4, $5::jsonb, NOW(), NOW() + INTERVAL '30 minutes')
        RETURNING *
      `,
      [
        commandId,
        userId,
        deviceId,
        reason,
        JSON.stringify({
          jobId,
          backupId,
          backupType,
          encrypted,
        }),
      ]
    );

    await client.query(
      'UPDATE backup_jobs SET "commandId" = $1 WHERE id = $2',
      [commandId, jobId]
    );

    await insertAuditLog(client, {
      userId,
      deviceId,
      commandId,
      action: 'BACKUP_QUEUED',
      metadata: {
        backupId,
        jobId,
        commandId,
        deviceName: device.name,
        backupType,
      },
    });

    await client.query('COMMIT');

    res.status(201).json({
      backup: mapBackup(backupResult.rows[0]),
      job: mapJob(jobResult.rows[0]),
      command: {
        id: commandResult.rows[0].id,
        status: commandResult.rows[0].status,
      },
      message: 'Backup command queued for the enrolled device agent.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to create backup' });
  } finally {
    client.release();
  }
});

router.post('/backups/restore', requireAuth, requireRecentAuthentication,  async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const backupId = parseOptionalString(req.body?.backupId);
    const targetDeviceId = parseOptionalString(req.body?.targetDeviceId);

    if (!backupId || !targetDeviceId) {
      res.status(400).json({ error: 'backupId and targetDeviceId are required' });
      return;
    }

    const backupResult = await client.query(
      'SELECT * FROM device_backups WHERE id = $1 AND "userId" = $2 LIMIT 1',
      [backupId, userId]
    );
    const backup = backupResult.rows[0];

    if (!backup) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }

    if (backup.status !== 'COMPLETED') {
      res.status(400).json({ error: 'Only completed backups can be restored' });
      return;
    }

    const targetDevice = await loadDevice(client, userId, targetDeviceId);
    if (!targetDevice) {
      res.status(404).json({ error: 'Target device not found' });
      return;
    }

    await client.query('BEGIN');

    const restoreJobId = createId();
    const commandId = createId();

    const restoreJobResult = await client.query(
      `
        INSERT INTO backup_restore_jobs (
          id, "userId", "backupId", "sourceDeviceId", "targetDeviceId", status, progress, "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, 'QUEUED'::"BackupStatus", 0, NOW())
        RETURNING *
      `,
      [restoreJobId, userId, backup.id, backup.deviceId, targetDeviceId]
    );

    const commandResult = await client.query(
      `
        INSERT INTO device_commands (
          id, "userId", "deviceId", command, status, reason, payload, "issuedAt", "expiresAt"
        )
        VALUES ($1, $2, $3, 'RESTORE_BACKUP', 'QUEUED', 'User requested backup restore', $4::jsonb, NOW(), NOW() + INTERVAL '30 minutes')
        RETURNING *
      `,
      [
        commandId,
        userId,
        targetDeviceId,
        JSON.stringify({
          restoreJobId,
          backupId: backup.id,
          fileKey: backup.fileKey,
          encrypted: backup.encrypted,
          checksum: backup.checksum,
        }),
      ]
    );

    await insertAuditLog(client, {
      userId,
      deviceId: targetDeviceId,
      commandId,
      action: 'RESTORE_BACKUP_QUEUED',
      metadata: {
        restoreJobId,
        backupId: backup.id,
        targetDeviceName: targetDevice.name,
      },
    });

    await client.query('COMMIT');

    res.status(201).json({
      restoreJob: mapJob(restoreJobResult.rows[0]),
      command: {
        id: commandResult.rows[0].id,
        status: commandResult.rows[0].status,
      },
      message: 'Restore command queued for target device agent.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to restore backup' });
  } finally {
    client.release();
  }
});

router.post('/backups/agent-status', async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);
    const jobId = parseOptionalString(req.body?.jobId);
    const status = String(req.body?.status || '').trim().toUpperCase();
    const progress = Number(req.body?.progress ?? 0);

    if (!jobId || !status) {
      res.status(400).json({ error: 'jobId and status are required' });
      return;
    }

    if (!['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'EXPIRED'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }

    const jobResult = await client.query(
      'SELECT * FROM backup_jobs WHERE id = $1 LIMIT 1',
      [jobId]
    );
    const job = jobResult.rows[0];

    if (!job) {
      res.status(404).json({ error: 'Backup job not found' });
      return;
    }

    await client.query('BEGIN');

    await client.query(
      `
        UPDATE backup_jobs
        SET
          status = $1::"BackupStatus",
          progress = $2,
          "failureReason" = $3,
          "startedAt" = CASE WHEN $1 = 'RUNNING'::"BackupStatus" THEN COALESCE("startedAt", NOW()) ELSE "startedAt" END,
          "completedAt" = CASE WHEN $1 = 'COMPLETED'::"BackupStatus" THEN NOW() ELSE "completedAt" END
        WHERE id = $4
      `,
      [status, Number.isFinite(progress) ? progress : 0, req.body?.failureReason || null, jobId]
    );

    if (job.backupId) {
      await client.query(
        `
          UPDATE device_backups
          SET
            status = $1::"BackupStatus",
            "fileKey" = COALESCE($2, "fileKey"),
            "fileUrl" = COALESCE($3, "fileUrl"),
            checksum = COALESCE($4, checksum),
            "sizeBytes" = COALESCE($5, "sizeBytes"),
            metadata = CASE WHEN $6::jsonb IS NULL THEN metadata ELSE $6::jsonb || jsonb_strip_nulls(jsonb_build_object('legalHold', metadata->'legalHold', 'securityHold', metadata->'securityHold')) END,
            "startedAt" = CASE WHEN $1 = 'RUNNING'::"BackupStatus" THEN COALESCE("startedAt", NOW()) ELSE "startedAt" END,
            "completedAt" = CASE WHEN $1 = 'COMPLETED'::"BackupStatus" THEN NOW() ELSE "completedAt" END,
            "failedAt" = CASE WHEN $1 = 'FAILED'::"BackupStatus" THEN NOW() ELSE "failedAt" END,
            "failureReason" = COALESCE($7, "failureReason"),
            "updatedAt" = NOW()
          WHERE id = $8
        `,
        [
          status,
          req.body?.fileKey || null,
          req.body?.fileUrl || null,
          req.body?.checksum || null,
          req.body?.sizeBytes !== undefined ? Number(req.body.sizeBytes) : null,
          req.body?.metadata ? JSON.stringify(req.body.metadata) : null,
          req.body?.failureReason || null,
          job.backupId,
        ]
      );
    }

    await insertAuditLog(client, {
      userId: job.userId || userId,
      deviceId: job.deviceId,
      action: `BACKUP_${status}`,
      severity: status === 'FAILED' ? 'WARNING' : 'INFO',
      metadata: {
        jobId: job.id,
        backupId: job.backupId,
        progress: Number.isFinite(progress) ? progress : 0,
      },
    });

    // Tell the automation engine, in the same transaction. A failure to publish never affects the backup update (savepoint).
    if (status === 'COMPLETED' || status === 'FAILED') {
      await automationEngine.publishFromTransaction(client, {
        userId: job.userId || userId,
        type: status === 'COMPLETED' ? 'BACKUP_COMPLETED' : 'BACKUP_FAILED',
        payload: {...(job.deviceId ? { deviceId: String(job.deviceId) } : {}), jobId: String(job.id)},
        source: 'backup-service',
        idempotencyKey: `backup:${job.id}:${status}`,
      });
    }

    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message || 'Unable to update backup status' });
  } finally {
    client.release();
  }
});

router.delete('/backups/:id', requireAuth, requireRecentAuthentication,  async (req, res) => {
  const client = await pool.connect();
  try {
    const userId = getUserId(req);

    await client.query('BEGIN');
    const existing = await client.query('SELECT id, "deviceId", metadata FROM device_backups WHERE id = $1 AND "userId" = $2 FOR UPDATE', [req.params.id, userId]);
    if (!existing.rows[0]) {
      await client.query('ROLLBACK');
      res.status(404).json({ error: 'Backup not found' });
      return;
    }
    if (isOnLegalHold(existing.rows[0].metadata)) {
      await client.query('ROLLBACK');
      await insertAuditLog(client, {userId, deviceId: existing.rows[0].deviceId, action: 'BACKUP_DELETE_REFUSED_LEGAL_HOLD', severity: 'WARNING', metadata: {backupId: req.params.id}});
      return legalHoldResponse(res);
    }
    const result = await client.query(
      `DELETE FROM device_backups WHERE id = $1 AND "userId" = $2 AND ${NOT_ON_HOLD_SQL} RETURNING *`,
      [req.params.id, userId]
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return legalHoldResponse(res);
    }
    await client.query('COMMIT');

    await insertAuditLog(client, {
      userId,
      deviceId: result.rows[0].deviceId,
      action: 'BACKUP_DELETED',
      severity: 'WARNING',
      metadata: {
        backupId: req.params.id,
      },
    });

    res.json(mapBackup(result.rows[0]));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    res.status(500).json({ error: 'Unable to delete backup' });
  } finally {
    client.release();
  }
});

module.exports = router;

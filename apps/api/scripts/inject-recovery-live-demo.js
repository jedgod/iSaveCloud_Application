const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://isavecloud:Etikese1986@localhost:5432/isavecloud';

const userId = process.argv[2] || 'local-user';
const caseId = process.argv[3] || 'RC-2024-0001';

function id(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

async function injectLiveRows() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();

  try {
    const caseResult = await client.query(
      'SELECT id, "deviceId" FROM recovery_cases WHERE id = $1 AND "userId" = $2',
      [caseId, userId],
    );

    if (caseResult.rowCount === 0) {
      throw new Error(`Recovery case not found for user=${userId}, caseId=${caseId}`);
    }

    const recoveryCase = caseResult.rows[0];
    const deviceId = recoveryCase.deviceId;

    await client.query('BEGIN');

    await client.query(
      `
        INSERT INTO recovery_evidence (
          id,
          "recoveryCaseId",
          "deviceId",
          type,
          title,
          description,
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
      `,
      [
        id('ev'),
        caseId,
        deviceId,
        'LIVE_SIGNAL',
        'Live recovery telemetry ping',
        'Synthetic live event injected for end-to-end UI verification.',
        JSON.stringify({ source: 'inject-script', ts: new Date().toISOString() }),
      ],
    );

    await client.query(
      `
        INSERT INTO recovery_location_points (
          id,
          "recoveryCaseId",
          "deviceId",
          lat,
          lng,
          accuracy,
          source,
          "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      `,
      [id('loc'), caseId, deviceId, 37.7899, -122.4008, 6, 'device-heartbeat'],
    );

    await client.query(
      `
        INSERT INTO device_backups (
          id,
          "userId",
          "deviceId",
          "backupType",
          status,
          "fileKey",
          "fileUrl",
          "sizeBytes",
          encrypted,
          checksum,
          "startedAt",
          "completedAt",
          metadata,
          "createdAt",
          "updatedAt"
        )
        VALUES (
          $1,
          $2,
          $3,
          'RECOVERY',
          'COMPLETED',
          $4,
          $5,
          $6,
          TRUE,
          $7,
          NOW() - INTERVAL '2 minutes',
          NOW() - INTERVAL '1 minutes',
          $8::jsonb,
          NOW(),
          NOW()
        )
      `,
      [
        id('bkp'),
        userId,
        deviceId,
        `backups/${userId}/${deviceId}/live-${Date.now()}.enc`,
        `https://storage.isavecloud.local/backups/${userId}/${deviceId}/live-${Date.now()}.enc`,
        '73400320',
        `sha256-live-${Date.now()}`,
        JSON.stringify({ source: 'inject-script' }),
      ],
    );

    await client.query(
      `
        INSERT INTO device_audit_logs (
          id,
          "userId",
          "deviceId",
          action,
          severity,
          "ipAddress",
          metadata,
          "createdAt"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
      `,
      [
        id('aud'),
        userId,
        deviceId,
        'LIVE_RECOVERY_REFRESH',
        'INFO',
        '127.0.0.1',
        JSON.stringify({ source: 'inject-script', caseId }),
      ],
    );

    await client.query('COMMIT');

    console.log('Live recovery rows injected.');
    console.log(`userId=${userId} caseId=${caseId} deviceId=${deviceId}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

injectLiveRows().catch((error) => {
  console.error('Live injection failed:', error.message || error);
  process.exit(1);
});

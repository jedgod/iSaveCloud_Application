const path = require('path');
const { Client } = require('pg');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://isavecloud:Etikese1986@localhost:5432/isavecloud';

const DEMO = {
  userId: 'local-user',
  userEmail: 'local-user@isavecloud.dev',
  userName: 'Local Demo User',
  deviceId: 'demo-recovery-device-001',
  caseId: 'RC-2024-0001',
  backupId: 'demo-recovery-backup-001',
  evidenceId: 'demo-recovery-evidence-001',
  locationId: 'demo-recovery-location-001',
  auditId: 'demo-recovery-audit-001',
};

async function seedRecoveryDemo() {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      `
        INSERT INTO users (id, email, name, "createdAt")
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (id)
        DO UPDATE SET
          email = EXCLUDED.email,
          name = EXCLUDED.name
      `,
      [DEMO.userId, DEMO.userEmail, DEMO.userName],
    );

    await client.query(
      `
        INSERT INTO devices (
          id,
          "userId",
          name,
          type,
          status,
          model,
          platform,
          "serialNumber",
          imei,
          "storageUsedGb",
          "storageTotalGb",
          "monitoringEnabled",
          "remoteLockEnabled",
          "wipeProtectionEnabled",
          "factoryResetProtectionEnabled",
          "lastSeenAt",
          "lastSyncAt",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          $10, $11, TRUE, TRUE, TRUE, TRUE,
          NOW() - INTERVAL '2 minutes',
          NOW() - INTERVAL '3 minutes',
          NOW(),
          NOW()
        )
        ON CONFLICT (id)
        DO UPDATE SET
          "userId" = EXCLUDED."userId",
          name = EXCLUDED.name,
          type = EXCLUDED.type,
          status = EXCLUDED.status,
          model = EXCLUDED.model,
          platform = EXCLUDED.platform,
          "serialNumber" = EXCLUDED."serialNumber",
          imei = EXCLUDED.imei,
          "storageUsedGb" = EXCLUDED."storageUsedGb",
          "storageTotalGb" = EXCLUDED."storageTotalGb",
          "monitoringEnabled" = EXCLUDED."monitoringEnabled",
          "remoteLockEnabled" = EXCLUDED."remoteLockEnabled",
          "wipeProtectionEnabled" = EXCLUDED."wipeProtectionEnabled",
          "factoryResetProtectionEnabled" = EXCLUDED."factoryResetProtectionEnabled",
          "lastSeenAt" = EXCLUDED."lastSeenAt",
          "lastSyncAt" = EXCLUDED."lastSyncAt",
          "updatedAt" = NOW()
      `,
      [
        DEMO.deviceId,
        DEMO.userId,
        'iPhone 14 Pro Max',
        'PHONE',
        'LOCKED',
        'A2894',
        'iOS 17.4.1',
        'SN-DEMO-RECOVERY-001',
        '358604012345678',
        84,
        256,
      ],
    );

    await client.query(
      `
        INSERT INTO recovery_cases (
          id,
          "userId",
          "deviceId",
          type,
          status,
          "policeCaseNo",
          description,
          "lastKnownLocation",
          "openedAt"
        )
        VALUES ($1, $2, $3, 'STOLEN', 'LOST_MODE_ACTIVE', $4, $5, $6::jsonb, NOW() - INTERVAL '45 minutes')
        ON CONFLICT (id)
        DO UPDATE SET
          "userId" = EXCLUDED."userId",
          "deviceId" = EXCLUDED."deviceId",
          type = EXCLUDED.type,
          status = EXCLUDED.status,
          "policeCaseNo" = EXCLUDED."policeCaseNo",
          description = EXCLUDED.description,
          "lastKnownLocation" = EXCLUDED."lastKnownLocation"
      `,
      [
        DEMO.caseId,
        DEMO.userId,
        DEMO.deviceId,
        'SFPD-2026-4821',
        'Demo seeded stolen-device recovery case for live module verification',
        JSON.stringify({ lat: 37.7893, lng: -122.4014, address: '123 Main St, San Francisco, CA 94105' }),
      ],
    );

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
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW() - INTERVAL '20 minutes')
        ON CONFLICT (id)
        DO UPDATE SET
          "recoveryCaseId" = EXCLUDED."recoveryCaseId",
          "deviceId" = EXCLUDED."deviceId",
          type = EXCLUDED.type,
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          metadata = EXCLUDED.metadata,
          "createdAt" = EXCLUDED."createdAt"
      `,
      [
        DEMO.evidenceId,
        DEMO.caseId,
        DEMO.deviceId,
        'LOST_MODE_ACTIVATED',
        'Lost Mode activated',
        'Device entered recovery posture with enhanced telemetry capture.',
        JSON.stringify({ source: 'seed-script', command: 'LOST_MODE_ACTIVATE' }),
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() - INTERVAL '5 minutes')
        ON CONFLICT (id)
        DO UPDATE SET
          "recoveryCaseId" = EXCLUDED."recoveryCaseId",
          "deviceId" = EXCLUDED."deviceId",
          lat = EXCLUDED.lat,
          lng = EXCLUDED.lng,
          accuracy = EXCLUDED.accuracy,
          source = EXCLUDED.source,
          "createdAt" = EXCLUDED."createdAt"
      `,
      [DEMO.locationId, DEMO.caseId, DEMO.deviceId, 37.7893, -122.4014, 8, 'device-heartbeat'],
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
          NOW() - INTERVAL '35 minutes',
          NOW() - INTERVAL '30 minutes',
          $8::jsonb,
          NOW() - INTERVAL '35 minutes',
          NOW()
        )
        ON CONFLICT (id)
        DO UPDATE SET
          "userId" = EXCLUDED."userId",
          "deviceId" = EXCLUDED."deviceId",
          "backupType" = EXCLUDED."backupType",
          status = EXCLUDED.status,
          "fileKey" = EXCLUDED."fileKey",
          "fileUrl" = EXCLUDED."fileUrl",
          "sizeBytes" = EXCLUDED."sizeBytes",
          encrypted = EXCLUDED.encrypted,
          checksum = EXCLUDED.checksum,
          "startedAt" = EXCLUDED."startedAt",
          "completedAt" = EXCLUDED."completedAt",
          metadata = EXCLUDED.metadata,
          "updatedAt" = NOW()
      `,
      [
        DEMO.backupId,
        DEMO.userId,
        DEMO.deviceId,
        'backups/local-user/demo-recovery-device-001/recovery.enc',
        'https://storage.isavecloud.local/backups/local-user/demo-recovery-device-001/recovery.enc',
        '146800640',
        'sha256-demo-recovery-backup',
        JSON.stringify({ source: 'seed-script', files: 402, encrypted: true }),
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
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW() - INTERVAL '4 minutes')
        ON CONFLICT (id)
        DO UPDATE SET
          "userId" = EXCLUDED."userId",
          "deviceId" = EXCLUDED."deviceId",
          action = EXCLUDED.action,
          severity = EXCLUDED.severity,
          "ipAddress" = EXCLUDED."ipAddress",
          metadata = EXCLUDED.metadata,
          "createdAt" = EXCLUDED."createdAt"
      `,
      [
        DEMO.auditId,
        DEMO.userId,
        DEMO.deviceId,
        'RECOVERY_DASHBOARD_SEEDED',
        'INFO',
        '127.0.0.1',
        JSON.stringify({ source: 'seed-script', actorRole: 'owner' }),
      ],
    );

    await client.query('COMMIT');

    console.log('Recovery demo seed complete.');
    console.log(`User: ${DEMO.userId}`);
    console.log(`Device: ${DEMO.deviceId}`);
    console.log(`Case: ${DEMO.caseId}`);
    console.log('Open: http://localhost:3800/recovery');
    console.log(`Open case workspace: http://localhost:3800/recovery/${DEMO.caseId}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

seedRecoveryDemo().catch((error) => {
  console.error('Recovery demo seed failed:', error.message || error);
  process.exit(1);
});

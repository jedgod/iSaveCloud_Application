const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

async function upsertUserAndDevices() {
  const userId = 'local-user';

  await prisma.user.upsert({
    where: { id: userId },
    update: {
      email: 'local-user@isavecloud.dev',
      name: 'Local Demo User',
    },
    create: {
      id: userId,
      email: 'local-user@isavecloud.dev',
      name: 'Local Demo User',
    },
  });

  const devices = [
    {
      id: 'demo-device-1',
      name: 'iPhone 14 Pro Max',
      type: 'PHONE',
      status: 'ONLINE',
      model: 'A2894',
      platform: 'iOS 17.4.1',
      imei: '358604012345678',
      serialNumber: 'SN-IPHONE-14PM-001',
      storageUsedGb: 73,
      storageTotalGb: 256,
    },
    {
      id: 'demo-device-2',
      name: 'MacBook Pro 16',
      type: 'LAPTOP',
      status: 'OFFLINE',
      model: 'M2 Pro',
      platform: 'macOS 14.3',
      imei: null,
      serialNumber: 'SN-MBP16-M2P-002',
      storageUsedGb: 420,
      storageTotalGb: 512,
    },
    {
      id: 'demo-device-3',
      name: 'iPad Air 5',
      type: 'TABLET',
      status: 'LOCKED',
      model: '5th Gen',
      platform: 'iPadOS 17.4',
      imei: '353049998877661',
      serialNumber: 'SN-IPAD-AIR5-003',
      storageUsedGb: 88,
      storageTotalGb: 128,
    },
    {
      id: 'demo-device-4',
      name: 'Apple Watch Ultra 2',
      type: 'OTHER',
      status: 'ONLINE',
      model: 'Ultra 2',
      platform: 'watchOS 10.3',
      imei: null,
      serialNumber: 'SN-WATCH-ULTRA2-004',
      storageUsedGb: 4,
      storageTotalGb: 32,
    },
    {
      id: 'demo-device-5',
      name: 'iPhone 12',
      type: 'PHONE',
      status: 'OFFLINE',
      model: 'A2172',
      platform: 'iOS 16.7.5',
      imei: '350457991234560',
      serialNumber: 'SN-IPHONE-12-005',
      storageUsedGb: 45,
      storageTotalGb: 64,
    },
  ];

  for (const device of devices) {
    await prisma.device.upsert({
      where: { id: device.id },
      update: {
        userId,
        name: device.name,
        type: device.type,
        status: device.status,
        model: device.model,
        platform: device.platform,
        imei: device.imei,
        serialNumber: device.serialNumber,
        storageUsedGb: device.storageUsedGb,
        storageTotalGb: device.storageTotalGb,
        monitoringEnabled: true,
        remoteLockEnabled: true,
        wipeProtectionEnabled: true,
        factoryResetProtectionEnabled: true,
      },
      create: {
        id: device.id,
        userId,
        name: device.name,
        type: device.type,
        status: device.status,
        model: device.model,
        platform: device.platform,
        imei: device.imei,
        serialNumber: device.serialNumber,
        storageUsedGb: device.storageUsedGb,
        storageTotalGb: device.storageTotalGb,
        monitoringEnabled: true,
        remoteLockEnabled: true,
        wipeProtectionEnabled: true,
        factoryResetProtectionEnabled: true,
      },
    });
  }

  return { userId, devices };
}

async function seedLocations(userId) {
  const locations = [
    {
      id: 'demo-loc-001',
      userId,
      deviceId: 'demo-device-1',
      lat: 37.7749,
      lng: -122.4194,
      address: '123 Main St, San Francisco, CA',
      city: 'San Francisco',
      region: 'CA',
      country: 'USA',
      battery: 83,
      networkType: 'LTE',
      markerColor: 'green',
      source: 'DEVICE_AGENT',
      recordedAt: new Date(Date.now() - 2 * 60 * 1000),
    },
    {
      id: 'demo-loc-002',
      userId,
      deviceId: 'demo-device-2',
      lat: 37.789,
      lng: -122.401,
      address: '456 Market St, San Francisco, CA',
      city: 'San Francisco',
      region: 'CA',
      country: 'USA',
      battery: 62,
      networkType: 'WIFI',
      markerColor: 'blue',
      source: 'DEVICE_AGENT',
      recordedAt: new Date(Date.now() - 12 * 60 * 60 * 1000),
    },
    {
      id: 'demo-loc-003',
      userId,
      deviceId: 'demo-device-3',
      lat: 37.7835,
      lng: -122.409,
      address: '789 3rd St, San Francisco, CA',
      city: 'San Francisco',
      region: 'CA',
      country: 'USA',
      battery: 41,
      networkType: 'LTE',
      markerColor: 'orange',
      source: 'DEVICE_AGENT',
      recordedAt: new Date(Date.now() - 15 * 60 * 1000),
    },
    {
      id: 'demo-loc-004',
      userId,
      deviceId: 'demo-device-4',
      lat: 37.8044,
      lng: -122.2711,
      address: '1 City Center, Oakland, CA',
      city: 'Oakland',
      region: 'CA',
      country: 'USA',
      battery: 78,
      networkType: 'LTE',
      markerColor: 'purple',
      source: 'DEVICE_AGENT',
      recordedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    },
    {
      id: 'demo-loc-005',
      userId,
      deviceId: 'demo-device-5',
      lat: 34.0522,
      lng: -118.2437,
      address: '500 S Grand Ave, Los Angeles, CA',
      city: 'Los Angeles',
      region: 'CA',
      country: 'USA',
      battery: 12,
      networkType: 'LTE',
      markerColor: 'red',
      source: 'DEVICE_AGENT',
      recordedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    },
  ];

  for (const loc of locations) {
    await prisma.deviceLocation.upsert({
      where: { id: loc.id },
      update: { ...loc },
      create: { ...loc },
    });
  }

  return locations;
}

async function seedBackupsAndJobs(userId) {
  const completedAt = hoursAgo(2);
  const runningAt = hoursAgo(1.5);

  const backups = [
    {
      id: 'demo-backup-001',
      deviceId: 'demo-device-1',
      backupType: 'FULL',
      status: 'COMPLETED',
      fileKey: 'backups/local-user/demo-device-1/full_2026_05_28_1200.enc',
      fileUrl: 'https://storage.isavecloud.local/backups/local-user/demo-device-1/full_2026_05_28_1200.enc',
      sizeBytes: BigInt(145_291_223),
      encrypted: true,
      checksum: 'sha256:7b3d8d3a4ad16f1122f6c8d2e7b17f0f',
      startedAt: hoursAgo(3),
      completedAt,
      failedAt: null,
      failureReason: null,
      metadata: { demoSeed: true, files: 1242, photos: 389, contacts: 1201 },
    },
    {
      id: 'demo-backup-002',
      deviceId: 'demo-device-2',
      backupType: 'INCREMENTAL',
      status: 'RUNNING',
      fileKey: 'backups/local-user/demo-device-2/incremental_2026_05_28_1330.enc',
      fileUrl: null,
      sizeBytes: BigInt(52_774_998),
      encrypted: true,
      checksum: null,
      startedAt: runningAt,
      completedAt: null,
      failedAt: null,
      failureReason: null,
      metadata: { demoSeed: true, stage: 'uploading-chunks', filesScanned: 488 },
    },
    {
      id: 'demo-backup-003',
      deviceId: 'demo-device-3',
      backupType: 'EVIDENCE',
      status: 'QUEUED',
      fileKey: null,
      fileUrl: null,
      sizeBytes: BigInt(0),
      encrypted: true,
      checksum: null,
      startedAt: null,
      completedAt: null,
      failedAt: null,
      failureReason: null,
      metadata: { demoSeed: true, reason: 'Queued from lost mode workflow' },
    },
    {
      id: 'demo-backup-004',
      deviceId: 'demo-device-1',
      backupType: 'RECOVERY',
      status: 'FAILED',
      fileKey: null,
      fileUrl: null,
      sizeBytes: BigInt(0),
      encrypted: true,
      checksum: null,
      startedAt: hoursAgo(8),
      completedAt: null,
      failedAt: hoursAgo(7.5),
      failureReason: 'Agent connectivity interrupted during block upload',
      metadata: { demoSeed: true, retriable: true, retryAfterMinutes: 15 },
    },
  ];

  for (const backup of backups) {
    await prisma.deviceBackup.upsert({
      where: { id: backup.id },
      update: {
        userId,
        deviceId: backup.deviceId,
        backupType: backup.backupType,
        status: backup.status,
        fileKey: backup.fileKey,
        fileUrl: backup.fileUrl,
        sizeBytes: backup.sizeBytes,
        encrypted: backup.encrypted,
        checksum: backup.checksum,
        startedAt: backup.startedAt,
        completedAt: backup.completedAt,
        failedAt: backup.failedAt,
        failureReason: backup.failureReason,
        metadata: backup.metadata,
      },
      create: {
        id: backup.id,
        userId,
        deviceId: backup.deviceId,
        backupType: backup.backupType,
        status: backup.status,
        fileKey: backup.fileKey,
        fileUrl: backup.fileUrl,
        sizeBytes: backup.sizeBytes,
        encrypted: backup.encrypted,
        checksum: backup.checksum,
        startedAt: backup.startedAt,
        completedAt: backup.completedAt,
        failedAt: backup.failedAt,
        failureReason: backup.failureReason,
        metadata: backup.metadata,
      },
    });
  }

  const jobs = [
    {
      id: 'demo-job-001',
      deviceId: 'demo-device-1',
      backupId: 'demo-backup-001',
      backupType: 'FULL',
      status: 'COMPLETED',
      progress: 100,
      requestedBy: 'DEMO_SEED',
      failureReason: null,
      startedAt: hoursAgo(3),
      completedAt,
    },
    {
      id: 'demo-job-002',
      deviceId: 'demo-device-2',
      backupId: 'demo-backup-002',
      backupType: 'INCREMENTAL',
      status: 'RUNNING',
      progress: 67,
      requestedBy: 'DEMO_SEED',
      failureReason: null,
      startedAt: runningAt,
      completedAt: null,
    },
    {
      id: 'demo-job-003',
      deviceId: 'demo-device-3',
      backupId: 'demo-backup-003',
      backupType: 'EVIDENCE',
      status: 'QUEUED',
      progress: 0,
      requestedBy: 'DEMO_SEED',
      failureReason: null,
      startedAt: null,
      completedAt: null,
    },
    {
      id: 'demo-job-004',
      deviceId: 'demo-device-1',
      backupId: 'demo-backup-004',
      backupType: 'RECOVERY',
      status: 'FAILED',
      progress: 34,
      requestedBy: 'DEMO_SEED',
      failureReason: 'Agent connectivity interrupted during block upload',
      startedAt: hoursAgo(8),
      completedAt: null,
    },
  ];

  for (const job of jobs) {
    await prisma.backupJob.upsert({
      where: { id: job.id },
      update: {
        userId,
        deviceId: job.deviceId,
        backupId: job.backupId,
        backupType: job.backupType,
        status: job.status,
        progress: job.progress,
        requestedBy: job.requestedBy,
        failureReason: job.failureReason,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
      },
      create: {
        id: job.id,
        userId,
        deviceId: job.deviceId,
        backupId: job.backupId,
        backupType: job.backupType,
        status: job.status,
        progress: job.progress,
        requestedBy: job.requestedBy,
        failureReason: job.failureReason,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
      },
    });
  }

  await prisma.backupRestoreJob.upsert({
    where: { id: 'demo-restore-001' },
    update: {
      userId,
      backupId: 'demo-backup-001',
      sourceDeviceId: 'demo-device-1',
      targetDeviceId: 'demo-device-3',
      status: 'RUNNING',
      progress: 45,
      failureReason: null,
      startedAt: hoursAgo(1),
      completedAt: null,
    },
    create: {
      id: 'demo-restore-001',
      userId,
      backupId: 'demo-backup-001',
      sourceDeviceId: 'demo-device-1',
      targetDeviceId: 'demo-device-3',
      status: 'RUNNING',
      progress: 45,
      failureReason: null,
      startedAt: hoursAgo(1),
      completedAt: null,
    },
  });

  await prisma.deviceAuditLog.create({
    data: {
      id: 'demo-audit-backup-seed-001',
      userId,
      deviceId: 'demo-device-1',
      action: 'BACKUP_DEMO_DATASEEDED',
      severity: 'INFO',
      metadata: {
        demoSeed: true,
        backups: backups.length,
        jobs: jobs.length,
        seededAt: new Date().toISOString(),
      },
    },
  }).catch(async (error) => {
    if (String(error?.code || '') !== 'P2002') {
      throw error;
    }
    await prisma.deviceAuditLog.update({
      where: { id: 'demo-audit-backup-seed-001' },
      data: {
        metadata: {
          demoSeed: true,
          backups: backups.length,
          jobs: jobs.length,
          seededAt: new Date().toISOString(),
        },
      },
    });
  });

  return { backups, jobs };
}

async function main() {
  const { userId } = await upsertUserAndDevices();
  await seedLocations(userId);
  const { backups, jobs } = await seedBackupsAndJobs(userId);

  const [backupCount, jobCount, stats] = await Promise.all([
    prisma.deviceBackup.count({ where: { userId } }),
    prisma.backupJob.count({ where: { userId } }),
    prisma.deviceBackup.groupBy({
      by: ['status'],
      where: { userId },
      _count: { _all: true },
    }),
  ]);

  console.log('Seed complete');
  console.log(`User: ${userId}`);
  console.log(`Backups: ${backupCount}`);
  console.log(`Jobs: ${jobCount}`);
  console.log('Status distribution:', stats);
  console.log('Seeded backup IDs:', backups.map((b) => b.id).join(', '));
  console.log('Seeded job IDs:', jobs.map((j) => j.id).join(', '));
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

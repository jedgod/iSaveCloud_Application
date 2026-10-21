'use client';

import {useEffect, useState} from 'react';
import {
  backupApi,
  type BackupEligibleDevice,
  type BackupReadiness,
  type BackupStorageUsage,
  type BackupType,
  type DeviceBackup,
} from '../services/backup.api';

export function useBackups(deviceId?: string) {
  const [backups, setBackups] = useState<DeviceBackup[]>([]);
  const [usage, setUsage] = useState<BackupStorageUsage | null>(null);
  const [readiness, setReadiness] = useState<BackupReadiness | null>(null);
  const [eligibleDevices, setEligibleDevices] = useState<BackupEligibleDevice[]>([]);
  const [error, setError] = useState('');
  const [stats, setStats] = useState<{
    total: number;
    completed: number;
    failed: number;
    running: number;
    totalBytes: number;
    totalGb: number;
  } | null>(null);
  const [jobs, setJobs] = useState<
    Array<{
      id: string;
      backupType: BackupType;
      status: string;
      progress: number;
    }>
  >([]);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);

    try {
      const [backupRows, statRows, jobRows, usageRow, readinessRow, deviceRows] = await Promise.all([
        backupApi.list(deviceId),
        backupApi.stats(),
        backupApi.jobs(),
        backupApi.usage(),
        backupApi.readiness(),
        backupApi.eligibleSources(),
      ]);

      setBackups(backupRows);
      setStats(statRows);
      setJobs(jobRows);
      setUsage(usageRow);
      setReadiness(readinessRow);
      setEligibleDevices(deviceRows.devices);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load the Backup Center.');
    } finally {
      setLoading(false);
    }
  }

  async function createBackup(payload: {
    deviceId: string;
    backupType: BackupType;
    encrypted?: boolean;
    reason?: string;
    label?: string;
    categories?: string[];
    retentionDays?: number;
    networkPolicy?: string;
  }) {
    await backupApi.create(payload);
    await refresh();
  }

  async function restoreBackup(payload: {
    backupId: string;
    targetDeviceId: string;
    currentPassword: string;
  }) {
    await backupApi.restore(payload);
    await refresh();
  }

  async function deleteBackup(backupId: string) {
    await backupApi.delete(backupId);
    await refresh();
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  return {
    backups,
    usage,
    readiness,
    eligibleDevices,
    stats,
    jobs,
    loading,
    error,
    refresh,
    createBackup,
    restoreBackup,
    deleteBackup,
  };
}

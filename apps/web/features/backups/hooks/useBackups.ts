'use client';

import {useEffect, useState} from 'react';
import {
  backupApi,
  type BackupType,
  type DeviceBackup,
} from '../services/backup.api';

export function useBackups(deviceId?: string) {
  const [backups, setBackups] = useState<DeviceBackup[]>([]);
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
      const [backupRows, statRows, jobRows] = await Promise.all([
        backupApi.list(deviceId),
        backupApi.stats(),
        backupApi.jobs(),
      ]);

      setBackups(backupRows);
      setStats(statRows);
      setJobs(jobRows);
    } finally {
      setLoading(false);
    }
  }

  async function createBackup(payload: {
    deviceId: string;
    backupType: BackupType;
    encrypted?: boolean;
    reason?: string;
  }) {
    await backupApi.create(payload);
    await refresh();
  }

  async function restoreBackup(payload: {
    backupId: string;
    targetDeviceId: string;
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
    stats,
    jobs,
    loading,
    refresh,
    createBackup,
    restoreBackup,
    deleteBackup,
  };
}

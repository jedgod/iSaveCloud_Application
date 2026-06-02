'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import {recoveryApi} from '../services/recovery.api';
import {deviceApi} from '@/features/devices/services/device.api';

export function useRecovery() {
  const [cases, setCases] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [trustedContacts, setTrustedContacts] = useState<any[]>([]);
  const [restoreJobs, setRestoreJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeCase = cases[0] ?? null;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const [caseRows, deviceRows, jobRows, contacts] = await Promise.all([
        recoveryApi.listCases(),
        deviceApi.list(),
        recoveryApi.listRestoreJobs(),
        recoveryApi.listTrustedContacts(),
      ]);

      setCases(caseRows);
      setDevices(deviceRows);
      setRestoreJobs(jobRows);
      setTrustedContacts(contacts);

      const selectedDeviceId = caseRows[0]?.deviceId ?? deviceRows[0]?.id;
      if (selectedDeviceId) {
        setBackups(await recoveryApi.listBackups(selectedDeviceId));
      }
    } catch (refreshError) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : 'Unable to load recovery data.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  async function reportMissing(payload: any) {
    const created = await recoveryApi.reportMissing(payload);
    setCases(prev => [created, ...prev]);
    return created;
  }

  async function downloadBackup(backupId: string) {
    const result = await recoveryApi.createBackupDownloadUrl(backupId);
    window.open(result.downloadUrl, '_blank');
  }

  function generatePoliceReport(caseId: string) {
    const api = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

    window.open(
      `${api}/recovery-cases/${caseId}/police-report`,
      '_blank',
      'noopener,noreferrer',
    );
  }

  async function downloadPoliceReport(caseId: string) {
    generatePoliceReport(caseId);
  }

  async function downloadEvidenceZip(caseId: string) {
    window.open(recoveryApi.evidenceZipUrl(caseId), '_blank');
  }

  async function notifyTrustedContacts(caseId: string) {
    return recoveryApi.notifyTrustedContacts(caseId);
  }

  async function startRestore(payload: any) {
    const job = await recoveryApi.startRestore(payload);
    setRestoreJobs(prev => [job, ...prev]);
  }

  async function auditDashboard(caseId: string) {
    return recoveryApi.auditDashboard(caseId);
  }

  const stats = useMemo(
    () => ({
      openCases: cases.filter(c => c.status === 'OPEN').length,
      lostModeActive: cases.filter(c => c.status === 'OPEN').length,
      backupsAvailable: backups.length,
      restoreJobs: restoreJobs.length,
      trustedContacts: trustedContacts.length,
    }),
    [cases, backups, restoreJobs, trustedContacts],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    loading,
    cases,
    activeCase,
    devices,
    backups,
    trustedContacts,
    restoreJobs,
    error,
    stats,
    refresh,
    reportMissing,
    downloadBackup,
    generatePoliceReport,
    downloadPoliceReport,
    downloadEvidenceZip,
    notifyTrustedContacts,
    startRestore,
    auditDashboard,
  };
}

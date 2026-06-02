import {liveRequest} from '@/lib/live-api-client';

export type BackupType = 'FULL' | 'INCREMENTAL' | 'EVIDENCE' | 'RECOVERY';
export type BackupStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED';

export type DeviceBackup = {
  id: string;
  userId: string;
  deviceId: string;
  backupType: BackupType;
  status: BackupStatus;
  fileKey?: string;
  fileUrl?: string;
  sizeBytes: number;
  encrypted: boolean;
  checksum?: string;
  createdAt: string;
  completedAt?: string;
  device?: any;
};

export const backupApi = {
  list: (deviceId?: string) =>
    liveRequest<DeviceBackup[]>(
      deviceId ? `/backups?deviceId=${deviceId}` : '/backups',
    ),

  stats: () =>
    liveRequest<{
      total: number;
      completed: number;
      failed: number;
      running: number;
      totalBytes: number;
      totalGb: number;
    }>('/backups/stats'),

  jobs: () =>
    liveRequest<
      Array<{
        id: string;
        backupType: BackupType;
        status: BackupStatus;
        progress: number;
      }>
    >('/backups/jobs'),

  create: (payload: {
    deviceId: string;
    backupType: BackupType;
    encrypted?: boolean;
    reason?: string;
  }) =>
    liveRequest('/backups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  restore: (payload: {backupId: string; targetDeviceId: string}) =>
    liveRequest('/backups/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  delete: (backupId: string) =>
    liveRequest(`/backups/${backupId}`, {
      method: 'DELETE',
    }),
};

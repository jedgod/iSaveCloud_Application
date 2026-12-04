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
  metadata?: Record<string, unknown>;
  device?: any;
};

export type BackupStorageUsage = {
  plan: 'free' | 'basic' | 'pro' | 'enterprise';
  entitlementStatus: 'ACTIVE' | 'EXPIRED';
  totalBytes: number;
  usedBytes: number;
  reservedBytes: number;
  availableBytes: number;
  overQuota: boolean;
};

export type BackupReadiness = {
  score: number;
  plan: string;
  totalDevices: number;
  eligibleDevices: number;
  encryptionReady: boolean;
  automaticBackupEnabled: boolean;
  lastSuccessfulBackup?: string | null;
  nextScheduledBackup?: string | null;
  nextScheduledDescription?: string | null;
  restoreTestStatus: 'PASSED' | 'NOT_RUN' | 'FAILED';
  backupSuccessRate: number;
  protectedFiles: number;
  blockingIssues: string[];
  usage: BackupStorageUsage;
};

export type BackupEligibleDevice = {
  id: string;
  name: string;
  platform: string;
  model?: string | null;
  status: string;
  trustStatus: string;
  lastSeen?: string | null;
  availableBytes: number;
  backupAgentStatus?: string;
  permissionStatus?: string;
  eligible: boolean;
  exclusions: string[];
};

export type BackupPolicySummary = {
  id: string;
  deviceId: string;
  deviceName: string;
  deviceType?: string;
  deviceModel?: string | null;
  deviceStatus?: string;
  deviceTrustStatus?: string;
  enabled: boolean;
  schedule: string;
  wifiOnly: boolean;
  chargingOnly: boolean;
  minimumBatteryPercent: number;
  selectedFolders: string[];
  retentionDays: number;
  timezone?: string;
  description?: string;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  lastResult?: string | null;
  lastBackupStatus?: string | null;
  updatedAt?: string;
};

export const backupApi = {
  usage: () => liveRequest<BackupStorageUsage>('/storage/usage'),

  readiness: () => liveRequest<BackupReadiness>('/backups/readiness'),

  eligibleSources: () =>
    liveRequest<{devices: BackupEligibleDevice[]}>(
      '/backups/eligible-source-devices',
    ),

  eligibleDestinations: (backupId: string) =>
    liveRequest<{
      eligible: BackupEligibleDevice[];
      excluded: BackupEligibleDevice[];
    }>(`/backups/eligible-destination-devices?backupId=${encodeURIComponent(backupId)}`),

  policies: () =>
    liveRequest<{policies: BackupPolicySummary[]}>('/backups/policies'),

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
    label?: string;
    categories?: string[];
    retentionDays?: number;
    networkPolicy?: string;
  }) =>
    liveRequest('/backups', {
      method: 'POST',
      headers: {'Idempotency-Key': globalThis.crypto.randomUUID()},
      body: JSON.stringify(payload),
    }),

  restore: (payload: {
    backupId: string;
    targetDeviceId: string;
    currentPassword: string;
  }) =>
    liveRequest('/backups/restore', {
      method: 'POST',
      headers: {'Idempotency-Key': globalThis.crypto.randomUUID()},
      body: JSON.stringify(payload),
    }),

  delete: (backupId: string) =>
    liveRequest(`/backups/${backupId}`, {
      method: 'DELETE',
    }),

  policy: (deviceId: string) =>
    liveRequest<Record<string, unknown>>(`/backups/policy/${deviceId}`),

  savePolicy: (deviceId: string, payload: Record<string, unknown>) =>
    liveRequest(`/backups/policy/${deviceId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  setLegalHold: (backupId: string, enabled: boolean) =>
    liveRequest(`/backups/${backupId}/legal-hold`, {
      method: 'PATCH',
      body: JSON.stringify({enabled}),
    }),

  testRestore: (backupId: string) =>
    liveRequest<{
      backupId: string;
      passed: boolean;
      checks: Record<string, boolean | number>;
    }>(`/backups/${backupId}/test-restore`, {method: 'POST'}),
};

import type {
  Device,
  DeviceAuditLog,
  DeviceCommand,
  DeviceHeartbeat,
} from '@/features/devices/types/device.types';

export type RecoveryCaseStatus =
  | 'OPEN'
  | 'INVESTIGATING'
  | 'RECOVERED'
  | 'CLOSED';
export type RecoveryCaseType = 'MISSING' | 'STOLEN';

export type RecoveryEvidenceType =
  | 'LAST_KNOWN_LOCATION'
  | 'LIVE_LOCATION'
  | 'IP_NETWORK_CHANGE'
  | 'SIM_CHANGE'
  | 'DEVICE_UNLOCK_ATTEMPT'
  | 'TAMPER_SIGNAL'
  | 'COMMAND_HISTORY'
  | 'OWNER_PROOF'
  | 'CLOUD_BACKUP_SNAPSHOT'
  | 'AUDIT_TRAIL'
  | 'POLICE_PACKAGE';

export type RecoveryCase = {
  id: string;
  userId: string;
  deviceId: string;
  type: RecoveryCaseType;
  status: RecoveryCaseStatus;
  policeCaseNo?: string;
  description?: string;
  lastKnownLocation?: JsonLocation | null;
  openedAt: string;
  closedAt?: string;
  evidence?: RecoveryEvidence[];
  device?: Device | null;
};

export type JsonLocation = {
  lat?: number;
  lng?: number;
  label?: string;
  timestamp?: string;
};

export type RecoveryEvidence = {
  id: string;
  recoveryCaseId: string;
  deviceId: string;
  type: RecoveryEvidenceType;
  title: string;
  description?: string;
  metadata?: Record<string, any>;
  createdAt: string;
};

export type DeviceBackup = {
  id: string;
  userId: string;
  deviceId: string;
  backupType: string;
  fileUrl: string;
  sizeBytes: number;
  encrypted: boolean;
  checksum?: string;
  createdAt: string;
};

export type BackupTransfer = {
  id: string;
  userId: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  backupId: string;
  status: string;
  createdAt: string;
  completedAt?: string;
};

export type TrustedContact = {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  relationship?: string;
};

export type RecoveryStore = {
  cases: RecoveryCase[];
  evidence: RecoveryEvidence[];
  backups: DeviceBackup[];
  transfers: BackupTransfer[];
};

export type RecoveryOverview = {
  recoveryCase?: RecoveryCase | null;
  device: Device;
  commands: DeviceCommand[];
  auditLogs: DeviceAuditLog[];
  heartbeats: DeviceHeartbeat[];
  evidence: RecoveryEvidence[];
  backups: DeviceBackup[];
  transfers: BackupTransfer[];
  trustedContacts: TrustedContact[];
};

export type ReportStolenDeviceInput = {
  type: RecoveryCaseType;
  description: string;
  policeCaseNo?: string;
  consentLocationTracking: boolean;
  notifyTrustedContacts: boolean;
  lockDevice: boolean;
};

export type TransferBackupInput = {
  backupId: string;
  targetDeviceId: string;
};

export type GeneratePoliceReportInput = {
  recoveryCaseId: string;
};

export type RecoveryPoliceReport = {
  recoveryCaseId: string;
  generatedAt: string;
  sections: Array<{
    title: string;
    items: Array<{label: string; value: string}>;
  }>;
  evidence: RecoveryEvidence[];
  exportName: string;
};

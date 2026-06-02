export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'SYNCING' | 'LOCKED';
export type DeviceType = 'PHONE' | 'TABLET' | 'LAPTOP' | 'DESKTOP' | 'OTHER';

export type Device = {
  id: string;
  userId: string;
  name: string;
  type: DeviceType;
  model?: string;
  serialNumber?: string;
  imei?: string;
  status: DeviceStatus;
  storageUsedGb: number;
  storageTotalGb: number;
  lastSyncAt?: string;
  location?: string;
  wipeProtectionEnabled: boolean;
  factoryResetProtectionEnabled: boolean;
  remoteLockEnabled: boolean;
  monitoringEnabled: boolean;
  createdAt: string;
};

export type RegisterDevicePayload = {
  name: string;
  type: DeviceType;
  model?: string;
  serialNumber?: string;
  imei?: string;
  storageTotalGb?: number;
};

export type DeviceCommandType =
  | 'SYNC_NOW'
  | 'REMOTE_LOCK'
  | 'PREVENT_WIPE'
  | 'ALLOW_WIPE'
  | 'GENERATE_REPORT'
  | 'ENABLE_MONITORING'
  | 'DISABLE_MONITORING'
  | 'LOST_MODE'
  | 'REVOKE_DEVICE';

export type DeviceCommandPayload = {
  command: DeviceCommandType;
  reason?: string;
  payload?: Record<string, any>;
};

export type DeviceCommandStatus =
  | 'QUEUED'
  | 'SENT'
  | 'ACKNOWLEDGED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED';

export type DeviceCommand = {
  id: string;
  deviceId: string;
  command: DeviceCommandType;
  status: DeviceCommandStatus;
  reason?: string;
  issuedAt: string;
  sentAt?: string;
  acknowledgedAt?: string;
  completedAt?: string;
  failedAt?: string;
  failureReason?: string;
};

export type DeviceAuditLog = {
  id: string;
  deviceId?: string;
  commandId?: string;
  action: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  metadata?: Record<string, any>;
  createdAt: string;
};

export type DeviceHeartbeat = {
  id: string;
  battery?: number;
  gps?: {
    lat?: number;
    lng?: number;
  };
  rooted?: boolean;
  charging?: boolean;
  network?: string;
  deviceId: string;
  createdAt: string;
};

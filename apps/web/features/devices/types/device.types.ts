export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'SYNCING' | 'LOCKED';
export type DeviceType = 'PHONE' | 'TABLET' | 'LAPTOP' | 'DESKTOP' | 'OTHER';

export type Device = {
  id: string;
  userId: string;
  name: string;
  type: DeviceType;
  model?: string;
  registrationSource?: string;
  brand?: string;
  modelNumber?: string;
  serialNumber?: string;
  imei?: string;
  imeiHash?: string;
  osFamily?: string;
  osVersion?: string;
  storageCapacity?: string;
  color?: string;
  deviceImageUrl?: string;
  customImageUrl?: string;
  trustStatus?: string;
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
  | 'LOCATE_DEVICE'
  | 'REMOTE_LOCATE'
  | 'REMOTE_LOCK'
  | 'LOCK_DEVICE'
  | 'PREVENT_WIPE'
  | 'ALLOW_WIPE'
  | 'GENERATE_REPORT'
  | 'GENERATE_RECOVERY_CASE'
  | 'ENABLE_MONITORING'
  | 'DISABLE_MONITORING'
  | 'LOST_MODE'
  | 'PLAY_ALARM'
  | 'REMOTE_WIPE'
  | 'BACKUP_DEVICE'
  | 'NOTIFY_CONTACTS'
  | 'REVOKE_DEVICE';

export type DeviceCommandPayload = {
  command?: DeviceCommandType;
  commandType?: DeviceCommandType;
  currentDeviceId?: string;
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

export type DeviceSecurityEvent = {
  id: string;
  userId?: string;
  deviceId: string;
  event_type?: string;
  eventType?: string;
  severity: 'INFO' | 'MEDIUM' | 'HIGH' | 'WARNING' | 'CRITICAL';
  metadata?: Record<string, any>;
  createdAt?: string;
};

export type DeviceStorageEvent = {
  id: string;
  userId?: string;
  deviceId: string;
  data_type?: string;
  dataType?: string;
  size_bytes?: number;
  sizeBytes?: number;
  metadata?: Record<string, any>;
  createdAt?: string;
};

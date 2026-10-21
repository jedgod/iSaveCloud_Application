
export type DevicePlatform =
  | "android"
  | "ios";

export type DeviceConnectionStatus =
  | "ONLINE"
  | "OFFLINE"
  | "UNKNOWN";

export type DeviceTrustStatus =
  | "VERIFIED"
  | "PENDING_VERIFICATION"
  | "REJECTED"
  | "SUSPENDED";

export type MobileDevice = {
  id: string;
  uniqueDeviceId: string;
  displayName: string;
  manufacturer: string | null;
  model: string | null;
  modelNumber: string | null;
  platform: DevicePlatform;
  osVersion: string | null;

  connectionStatus: DeviceConnectionStatus;
  trustStatus: DeviceTrustStatus;
  lastSeenAt: string | null;
  batteryLevel: number | null;
  networkType: string | null;

  imageUrl: string | null;

  isCurrentInstallation: boolean;
  supportsRemoteLock: boolean;
  supportsLostMode: boolean;
  supportsAlarm: boolean;
  supportsBackup: boolean;
};

export type DevicesResponse = {
  devices: MobileDevice[];
  counts: {
    total: number;
    online: number;
    offline: number;
  };
};

export type DeviceAction =
  | "OWNERSHIP"
  | "MAP"
  | "LOCATE"
  | "LOCK"
  | "LOST_MODE"
  | "PLAY_ALARM"
  | "PROTECTION"
  | "ENROLLMENT"
  | "BACKUP"
  | "NOTIFY"
  | "CASE";


export type DashboardTab =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "FAMILY"
  | "MORE";

export type RecoveryItem = {
  id: string;
  label: string;
  complete: boolean;
};

export type DashboardDevice = {
  id: string;
  name: string;
  model: string;
  online: boolean;
  network: string | null;
  batteryLevel: number | null;
  healthy: boolean;
  lastSeenLabel: string;
};

export type DashboardActivity = {
  id: string;
  type:
    | "SIGN_IN"
    | "DEVICE_REGISTERED"
    | "BACKUP"
    | "SECURITY"
    | "RECOVERY";
  title: string;
  subtitle: string;
  timeLabel: string;
};

export type DashboardData = {
  userName: string;
  planName: string;
  syncedLabel: string;
  unreadNotifications: number;

  recoveryReadiness: {
    score: number;
    label: string;
    items: RecoveryItem[];
  };

  primaryDevice: DashboardDevice | null;

  /** What the server can verify about the main device: never assumed. 'unknown' = not loaded yet. */
  protection: 'verified' | 'last_verified_offline' | 'unverified' | 'unknown';

  summary: {
    onlineDevices: number;
    totalDevices: number;
    storageUsedGb: number;
    storageTotalGb: number;
    trustedContacts: number;
    securityScore: number;
    lastSyncLabel: string;
  };

  securityAlerts: {
    count: number;
    message: string;
  };

  recentActivity: DashboardActivity[];
};

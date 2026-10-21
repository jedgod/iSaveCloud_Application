export type RecoveryCaseStatus =
  | "OPEN"
  | "INVESTIGATING"
  | "RECOVERED"
  | "CLOSED"
  | "SUSPENDED";

export type RecoveryCaseSummary = {
  id: string;
  caseNumber: string;
  status: RecoveryCaseStatus;
  deviceId: string;
  deviceName: string;
  updatedAt: string;
};

export type RecoveryLocation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  address: string | null;
  recordedAt: string;
};

export type RecoveryCenterData = {
  currentDevice: {
    id: string;
    displayName: string;
    isCurrentInstallation: boolean;
  };

  activeCase: RecoveryCaseSummary | null;

  liveLocation: {
    status:
      | "WAITING"
      | "AVAILABLE"
      | "STALE"
      | "DENIED";
    location: RecoveryLocation | null;
  };

  cases: RecoveryCaseSummary[];
  unreadNotifications: number;
};


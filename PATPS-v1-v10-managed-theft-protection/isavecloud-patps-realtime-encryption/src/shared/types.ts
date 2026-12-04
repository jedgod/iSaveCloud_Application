export type Severity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Platform = "WINDOWS" | "MACOS" | "LINUX" | "ANDROID" | "IOS";
export type DiskEncryptionState = "ENABLED" | "DISABLED" | "ENABLING" | "UNKNOWN" | "NOT_SUPPORTED";

export interface TrustedDeviceContext {
  tenantId: string;
  deviceId: string;
  ownerId: string;
  platform: Platform;
  managed: boolean;
  attested: boolean;
  attestedAt: Date | null;
  revoked: boolean;
}

export interface EndpointEvent {
  eventId: string;
  occurredAt: string;
  sequence: number;
  type:
    | "PROCESS_ALERT"
    | "FILE_BURST_MODIFICATION"
    | "RANSOMWARE_BEHAVIOR"
    | "AGENT_TAMPER"
    | "SECURITY_CONTROL_DISABLED"
    | "MALWARE_DETECTION"
    | "DISK_ENCRYPTION_CHANGED"
    | "HEARTBEAT";
  severity: Severity;
  summary: string;
  evidence: Record<string, unknown>;
}

export interface DiskPosture {
  state: DiskEncryptionState;
  mechanism: string | null;
  volumeId: string | null;
  collectedAt: string;
  evidenceDigest: string;
  source: "SIGNED_AGENT" | "MDM";
}

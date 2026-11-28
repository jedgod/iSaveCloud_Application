export type SensitiveAction =
  | "DEVICE_LOCK"
  | "LOST_MODE"
  | "BACKUP"
  | "REMOTE_WIPE"
  | "PREVENT_WIPE"
  | "RECOVERY_RESTORE"
  | "KEY_ROTATION"
  | "DEVICE_REVOKE";

export type ActorKind = "OWNER" | "ADMIN" | "SERVICE" | "DEVICE";

export interface Actor {
  id: string;
  kind: ActorKind;
  tenantId: string;
  sessionId?: string;
  serviceCapabilities?: string[];
  authenticatedAt: Date;
  stepUpAt?: Date;
  authnMethod?: "PASSKEY" | "TOTP" | "HARDWARE_KEY" | "SERVICE_CERT";
}

export interface DeviceTrust {
  id: string;
  tenantId: string;
  ownerId: string;
  managed: boolean;
  managementPlatform?: "ANDROID_ENTERPRISE" | "APPLE_MDM" | "WINDOWS_MDM" | "LINUX_AGENT";
  attested: boolean;
  attestedAt?: Date;
  revoked: boolean;
  publicKeyThumbprint: string;
}

export interface DecisionContext {
  actor: Actor;
  device: DeviceTrust;
  action: SensitiveAction;
  now: Date;
  requestId: string;
  reason: string;
  backupVerified?: boolean;
  recoveryApproved?: boolean;
  secondApproverId?: string;
  sameDeviceSessionVerified?: boolean;
}

export interface SecurityDecision {
  allowed: boolean;
  code: string;
  obligations: string[];
}

export interface CommandPayload {
  version: 1;
  commandId: string;
  tenantId: string;
  ownerId: string;
  deviceId: string;
  action: SensitiveAction;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
  audience: string;
  reason: string;
  policyVersion: string;
}

export interface SignedCommand {
  payload: CommandPayload;
  protectedHeader: { alg: string; kid: string; typ: "isc-command+jws" };
  signature: string;
}

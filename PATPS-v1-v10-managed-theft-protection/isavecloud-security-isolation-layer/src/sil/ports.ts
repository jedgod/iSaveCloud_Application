import { Actor, CommandPayload, DeviceTrust, SignedCommand } from "./types";

export interface SecurityPorts {
  loadActorFromTrustedSession(sessionId: string): Promise<Actor>;
  loadDevice(deviceId: string, tenantId: string): Promise<DeviceTrust>;
  verifyStepUp(actor: Actor, action: string): Promise<boolean>;
  verifyR6R7Authorization(input: {
    actorId: string; tenantId: string; deviceId: string; action: string; requestId: string;
  }): Promise<boolean>;
  verifyBackupReadiness(deviceId: string, tenantId: string): Promise<boolean>;
  verifySameDeviceOrTrustedSession(actor: Actor, device: DeviceTrust): Promise<boolean>;
  appendImmutableAudit(event: {
    eventId: string; tenantId: string; actorId: string; deviceId: string;
    action: string; outcome: string; reason: string; payloadHash?: string;
  }): Promise<void>;
  reserveNonce(input: { tenantId: string; deviceId: string; nonce: string; expiresAt: Date }): Promise<boolean>;
  signWithKms(kid: string, canonicalPayload: string): Promise<string>;
  verifyDeviceReceipt(device: DeviceTrust, receipt: unknown): Promise<boolean>;
  enqueueSignedCommand(command: SignedCommand): Promise<void>;
  isRemoteWipeEnabled(): boolean;
}

export interface RequestIdentity {
  /** Derived by auth middleware; never read from request JSON. */
  sessionId: string;
  tenantId: string;
}

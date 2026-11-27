export type Platform = "ANDROID" | "IOS" | "IPADOS";
export type TrustState = "UNENROLLED" | "CHALLENGE_PENDING" | "OWNERSHIP_VERIFIED" | "ENROLLMENT_PENDING" | "MANAGED_ACTIVE" | "STOLEN" | "RESET_SUSPECTED" | "TAMPERED" | "QUARANTINED" | "RECOVERY_PENDING" | "OWNER_VERIFIED" | "REENROLLMENT_PENDING";
export type SignalType = "HEARTBEAT" | "MANAGEMENT_REMOVED" | "POLICY_CHANGED" | "RESET_SUSPECTED" | "DEVICE_REENROLLED" | "ATTESTATION_FAILED";

export interface DeviceRecord {
  id: string; tenantId: string; ownerId: string; platform: Platform; trustState: TrustState;
  managed: boolean; stolen: boolean; trustGeneration: number; lastAttestedAt: Date | null;
  managementProviderId: string | null;
}

export interface ArpePorts {
  loadDevice(tenantId: string, deviceId: string): Promise<DeviceRecord>;
  verifyOwner(actorId: string, tenantId: string, deviceId: string, proof: unknown): Promise<boolean>;
  verifyFreshStepUp(actorId: string, purpose: string): Promise<boolean>;
  verifyEnrollmentProof(device: DeviceRecord, proof: unknown): Promise<boolean>;
  verifyPlatformAttestation(device: DeviceRecord, proof: unknown): Promise<boolean>;
  verifyR6R7Recovery(actorId: string, tenantId: string, deviceId: string): Promise<boolean>;
  enqueuePlatformEnrollment(device: DeviceRecord, challengeId: string): Promise<void>;
  enqueuePlatformPolicy(device: DeviceRecord, policyVersion: string): Promise<void>;
  appendImmutableAudit(e: {tenantId:string;deviceId:string;actorId:string;event:string;outcome:string;detail:string}): Promise<void>;
  preserveBackupRetention(tenantId: string, deviceId: string): Promise<void>;
  revokeDeviceCredentials(tenantId: string, deviceId: string, generation: number): Promise<void>;
  updateTrustState(tenantId: string, deviceId: string, state: string, generation?: number): Promise<void>;
  sendOwnerNotice(tenantId: string, deviceId: string, notice: string): Promise<void>;
  recordSignal(e: {tenantId:string;deviceId:string;signal:SignalType;confidence:string;evidenceDigest:string}): Promise<void>;
}

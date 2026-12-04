export type Platform = 'APPLE' | 'ANDROID';
export type OwnershipType = 'PERSONAL_BYOD' | 'CORPORATE_OWNED';
export type EnrollmentMode =
  | 'APPLE_USER_ENROLLMENT'
  | 'APPLE_DEVICE_ENROLLMENT'
  | 'APPLE_SUPERVISED_ADE'
  | 'ANDROID_WORK_PROFILE'
  | 'ANDROID_FULLY_MANAGED'
  | 'ANDROID_DEDICATED';

export type RemoteAction =
  | 'LOCK'
  | 'ENABLE_LOST_MODE'
  | 'DISABLE_LOST_MODE'
  | 'REQUEST_LOCATION'
  | 'PLAY_ALARM'
  | 'APPLY_RESET_HARDENING'
  | 'ERASE_DEVICE';

export type RemoteActionStatus =
  | 'AWAITING_APPROVAL'
  | 'QUEUED'
  | 'SENT'
  | 'ACKNOWLEDGED'
  | 'FAILED'
  | 'EXPIRED'
  | 'REJECTED';

export interface AuthenticatedActor {
  actorId: string;
  tenantId: string;
  roles: string[];
  stepUpVerifiedAt?: Date;
}

export interface ManagedDevice {
  id: string;
  tenantId: string;
  userId: string;
  platform: Platform;
  ownership: OwnershipType;
  enrollmentMode: EnrollmentMode;
  enrollmentActive: boolean;
  supervised: boolean;
  riskScore: number;
  lostModeActive: boolean;
  capabilities: string[];
  locationConsentAt?: Date | null;
  lastCheckinAt?: Date | null;
}

export interface RemoteActionRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  action: RemoteAction;
  status: RemoteActionStatus;
  requestedBy: string;
  approvedBy?: string | null;
  idempotencyKey: string;
  commandId?: string | null;
  createdAt: Date;
}

export interface ManagedDeviceRepository {
  findForTenant(tenantId: string, deviceId: string): Promise<ManagedDevice | null>;
}

export interface RemoteActionRepository {
  findByIdempotencyKey(tenantId: string, key: string): Promise<RemoteActionRecord | null>;
  findById(tenantId: string, actionId: string): Promise<RemoteActionRecord | null>;
  create(input: Omit<RemoteActionRecord, 'id' | 'createdAt'>): Promise<RemoteActionRecord>;
  attachCommand(tenantId: string, actionId: string, commandId: string): Promise<void>;
  setStatus(tenantId: string, actionId: string, status: RemoteActionStatus, reason?: string): Promise<void>;
  approveErase(tenantId: string, actionId: string, approverId: string): Promise<RemoteActionRecord>;
}

export interface RemoteCommandDispatcher {
  /** Enqueue only. Device/provider response must complete the command later. */
  enqueue(input: {
    tenantId: string;
    device: ManagedDevice;
    actionId: string;
    action: RemoteAction;
    requestedBy: string;
  }): Promise<{ commandId: string }>;
}

export interface AppendOnlyAuditWriter {
  append(input: {
    tenantId: string;
    actorId: string;
    deviceId: string;
    actionId: string;
    event: string;
    outcome: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
}

export interface EntitlementReader {
  assertAllowed(tenantId: string, action: RemoteAction, device: ManagedDevice): Promise<void>;
}

export interface StepUpVerifier {
  assertRecentStepUp(actor: AuthenticatedActor, action: RemoteAction): Promise<void>;
}

export interface SecondApproverVerifier {
  assertDistinctAuthorizedApprover(input: {
    tenantId: string;
    actionId: string;
    requestedBy: string;
    approverId: string;
    stepUpVerifiedAt?: Date;
  }): Promise<void>;
}

export interface PlatformProtectionAdapter {
  supports(device: ManagedDevice, action: RemoteAction): boolean;
  /** Provider-specific implementation should enqueue a policy/command, not claim execution. */
  prepareResetHardening(device: ManagedDevice, requestedBy: string, actionId: string): Promise<{ commandId: string }>;
}

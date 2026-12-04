import { ManagedDevice } from './ports';

export interface RecoveryCaseGateway {
  createOrGetMissingDeviceCase(input: {
    tenantId: string;
    deviceId: string;
    openedBy: string;
    reason: string;
  }): Promise<{ caseId: string; status: string }>;
}

export interface BackupPreservationGateway {
  /** Return inventory/retention metadata for backups that already exist in iSaveCloud. */
  captureExistingBackupInventory(input: {
    tenantId: string;
    deviceId: string;
  }): Promise<{ backupCount: number; latestBackupAt?: Date | null; recoveryPointIds: string[] }>;
}

export interface RecoveryEvidenceGateway {
  append(input: {
    tenantId: string;
    caseId: string;
    deviceId: string;
    actorId: string;
    event: string;
    details: Record<string, unknown>;
  }): Promise<void>;
}

export interface RecoveryDeviceLookup {
  findForTenant(tenantId: string, deviceId: string): Promise<ManagedDevice | null>;
}

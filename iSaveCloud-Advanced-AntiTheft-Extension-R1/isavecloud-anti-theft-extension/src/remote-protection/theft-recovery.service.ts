import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedActor } from './interfaces/ports';
import {
  BackupPreservationGateway,
  RecoveryCaseGateway,
  RecoveryDeviceLookup,
  RecoveryEvidenceGateway,
} from './interfaces/recovery-ports';

export const THEFT_RECOVERY_PORTS = {
  devices: Symbol('RecoveryDeviceLookup'),
  cases: Symbol('RecoveryCaseGateway'),
  backups: Symbol('BackupPreservationGateway'),
  evidence: Symbol('RecoveryEvidenceGateway'),
} as const;

@Injectable()
export class TheftRecoveryService {
  constructor(
    @Inject(THEFT_RECOVERY_PORTS.devices) private readonly devices: RecoveryDeviceLookup,
    @Inject(THEFT_RECOVERY_PORTS.cases) private readonly cases: RecoveryCaseGateway,
    @Inject(THEFT_RECOVERY_PORTS.backups) private readonly backups: BackupPreservationGateway,
    @Inject(THEFT_RECOVERY_PORTS.evidence) private readonly evidence: RecoveryEvidenceGateway,
  ) {}

  async openMissingDeviceCase(input: {
    actor: AuthenticatedActor;
    deviceId: string;
    reason: string;
  }) {
    const device = await this.devices.findForTenant(input.actor.tenantId, input.deviceId);
    if (!device) throw new NotFoundException('Registered device not found.');

    if (device.ownership === 'PERSONAL_BYOD' && device.userId !== input.actor.actorId) {
      throw new ForbiddenException('Only the registered personal device owner can open this recovery case.');
    }
    if (device.ownership === 'CORPORATE_OWNED' &&
      !input.actor.roles.some((r) => ['DEVICE_ADMIN', 'ORG_ADMIN', 'SUPER_ADMIN', 'DEVICE_OWNER'].includes(r))) {
      throw new ForbiddenException('Insufficient permission to open a corporate device recovery case.');
    }

    const recoveryCase = await this.cases.createOrGetMissingDeviceCase({
      tenantId: input.actor.tenantId,
      deviceId: input.deviceId,
      openedBy: input.actor.actorId,
      reason: input.reason,
    });

    // Preserve references to existing backups; do not claim that MDM can pull all
    // private data from a locked/stolen handset or start an unsupported extraction.
    const backupInventory = await this.backups.captureExistingBackupInventory({
      tenantId: input.actor.tenantId,
      deviceId: input.deviceId,
    });

    await this.evidence.append({
      tenantId: input.actor.tenantId,
      caseId: recoveryCase.caseId,
      deviceId: input.deviceId,
      actorId: input.actor.actorId,
      event: 'MISSING_DEVICE_CASE_OPENED',
      details: {
        platform: device.platform,
        ownership: device.ownership,
        enrollmentMode: device.enrollmentMode,
        backupCount: backupInventory.backupCount,
        latestBackupAt: backupInventory.latestBackupAt?.toISOString() ?? null,
        recoveryPointIds: backupInventory.recoveryPointIds,
      },
    });

    return {
      caseId: recoveryCase.caseId,
      status: recoveryCase.status,
      backupInventory,
      nextStep: 'Review device eligibility and separately authorize supported remote protection actions.',
    };
  }
}

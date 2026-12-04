import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import {
  AppendOnlyAuditWriter,
  AuthenticatedActor,
  EntitlementReader,
  ManagedDeviceRepository,
  PlatformProtectionAdapter,
  RemoteAction,
  RemoteActionRecord,
  RemoteActionRepository,
  RemoteCommandDispatcher,
  SecondApproverVerifier,
  StepUpVerifier,
} from './interfaces/ports';
import { DeviceActionPolicyService } from './policy/device-action-policy.service';
import { REMOTE_PROTECTION_PORTS } from './remote-protection.tokens';

const ERASE_PHRASE = 'ERASE COMPANY DEVICE';

@Injectable()
export class RemoteProtectionService {
  constructor(
    @Inject(REMOTE_PROTECTION_PORTS.devices) private readonly devices: ManagedDeviceRepository,
    @Inject(REMOTE_PROTECTION_PORTS.actions) private readonly actions: RemoteActionRepository,
    @Inject(REMOTE_PROTECTION_PORTS.dispatcher) private readonly dispatcher: RemoteCommandDispatcher,
    @Inject(REMOTE_PROTECTION_PORTS.audit) private readonly audit: AppendOnlyAuditWriter,
    @Inject(REMOTE_PROTECTION_PORTS.entitlements) private readonly entitlements: EntitlementReader,
    @Inject(REMOTE_PROTECTION_PORTS.secondApprover) private readonly secondApprover: SecondApproverVerifier,
    @Inject(REMOTE_PROTECTION_PORTS.stepUp) private readonly stepUp: StepUpVerifier,
    @Inject(REMOTE_PROTECTION_PORTS.platformAdapter) private readonly platformAdapter: PlatformProtectionAdapter,
    private readonly policy: DeviceActionPolicyService,
  ) {}

  async request(input: {
    actor: AuthenticatedActor;
    deviceId: string;
    action: RemoteAction;
    idempotencyKey: string;
    reason: string;
    confirmationPhrase?: string;
  }): Promise<RemoteActionRecord> {
    const { actor, deviceId, action, idempotencyKey, reason } = input;
    const existing = await this.actions.findByIdempotencyKey(actor.tenantId, idempotencyKey);
    if (existing) {
      if (existing.requestedBy !== actor.actorId) throw new ForbiddenException('Idempotency key belongs to another actor.');
      return existing;
    }

    const device = await this.devices.findForTenant(actor.tenantId, deviceId);
    if (!device) throw new NotFoundException('Managed device not found.');

    this.policy.assertAllowed(device, action);
    if (action !== 'DISABLE_LOST_MODE') await this.stepUp.assertRecentStepUp(actor, action);
    await this.entitlements.assertAllowed(actor.tenantId, action, device);

    if (action === 'ERASE_DEVICE') {
      if (input.confirmationPhrase !== ERASE_PHRASE) {
        throw new BadRequestException(`Type exactly: ${ERASE_PHRASE}`);
      }
      const pending = await this.actions.create({
        tenantId: actor.tenantId,
        deviceId,
        action,
        status: 'AWAITING_APPROVAL',
        requestedBy: actor.actorId,
        approvedBy: null,
        idempotencyKey,
        commandId: null,
      });
      await this.audit.append({
        tenantId: actor.tenantId,
        actorId: actor.actorId,
        deviceId,
        actionId: pending.id,
        event: 'REMOTE_ERASE_REQUESTED',
        outcome: 'AWAITING_SECOND_APPROVAL',
        metadata: { reason },
      });
      return pending;
    }

    if (!this.platformAdapter.supports(device, action)) {
      throw new ForbiddenException('The enrolled platform/provider does not support this action.');
    }

    const record = await this.actions.create({
      tenantId: actor.tenantId,
      deviceId,
      action,
      status: 'QUEUED',
      requestedBy: actor.actorId,
      approvedBy: null,
      idempotencyKey,
      commandId: null,
    });

    try {
      if (action === 'APPLY_RESET_HARDENING') {
        const result = await this.platformAdapter.prepareResetHardening(device, actor.actorId, record.id);
        await this.actions.attachCommand(actor.tenantId, record.id, result.commandId);
      } else {
        const result = await this.dispatcher.enqueue({
          tenantId: actor.tenantId,
          device,
          actionId: record.id,
          action,
          requestedBy: actor.actorId,
        });
        await this.actions.attachCommand(actor.tenantId, record.id, result.commandId);
      }
      await this.audit.append({
        tenantId: actor.tenantId,
        actorId: actor.actorId,
        deviceId,
        actionId: record.id,
        event: 'REMOTE_ACTION_QUEUED',
        outcome: 'QUEUED_NOT_EXECUTED',
        metadata: { action, reason },
      });
      return { ...record, status: 'QUEUED' };
    } catch (error) {
      await this.actions.setStatus(actor.tenantId, record.id, 'FAILED', 'DISPATCH_FAILED');
      await this.audit.append({
        tenantId: actor.tenantId,
        actorId: actor.actorId,
        deviceId,
        actionId: record.id,
        event: 'REMOTE_ACTION_DISPATCH_FAILED',
        outcome: 'FAILED',
        metadata: { action },
      });
      throw error;
    }
  }

  async approveErase(input: {
    actor: AuthenticatedActor;
    actionId: string;
    confirmationPhrase: string;
  }): Promise<RemoteActionRecord> {
    const { actor, actionId } = input;
    if (input.confirmationPhrase !== ERASE_PHRASE) {
      throw new BadRequestException(`Type exactly: ${ERASE_PHRASE}`);
    }
    const action = await this.actions.findById(actor.tenantId, actionId);
    if (!action || action.action !== 'ERASE_DEVICE' || action.status !== 'AWAITING_APPROVAL') {
      throw new NotFoundException('Pending erase approval not found.');
    }
    if (action.requestedBy === actor.actorId) {
      throw new ForbiddenException('The requester cannot approve their own erase request.');
    }
    await this.secondApprover.assertDistinctAuthorizedApprover({
      tenantId: actor.tenantId,
      actionId,
      requestedBy: action.requestedBy,
      approverId: actor.actorId,
      stepUpVerifiedAt: actor.stepUpVerifiedAt,
    });

    const device = await this.devices.findForTenant(actor.tenantId, action.deviceId);
    if (!device) throw new NotFoundException('Managed device not found.');
    this.policy.assertAllowed(device, 'ERASE_DEVICE');
    await this.entitlements.assertAllowed(actor.tenantId, 'ERASE_DEVICE', device);
    if (!this.platformAdapter.supports(device, 'ERASE_DEVICE')) {
      throw new ForbiddenException('The provider does not support erase for this device.');
    }

    const approved = await this.actions.approveErase(actor.tenantId, actionId, actor.actorId);
    const queued = await this.dispatcher.enqueue({
      tenantId: actor.tenantId,
      device,
      actionId,
      action: 'ERASE_DEVICE',
      requestedBy: action.requestedBy,
    });
    await this.actions.attachCommand(actor.tenantId, actionId, queued.commandId);
    await this.audit.append({
      tenantId: actor.tenantId,
      actorId: actor.actorId,
      deviceId: device.id,
      actionId,
      event: 'REMOTE_ERASE_SECOND_APPROVED_AND_QUEUED',
      outcome: 'QUEUED_NOT_EXECUTED',
    });
    return { ...approved, status: 'QUEUED', commandId: queued.commandId };
  }
}

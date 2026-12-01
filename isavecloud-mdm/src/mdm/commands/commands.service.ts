import {BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException} from '@nestjs/common';
import type {ManagedDevice, MdmCommand} from '../../generated/client';
import {randomBytes, randomUUID} from 'crypto';
import {AuditService} from '../../common/audit.service';
import {PrismaService, Tx} from '../../common/prisma.service';
import {EntitlementsService} from '../../entitlements/entitlements.service';
import type {Actor} from '../../platform/platform-auth';
import {evaluateCapability, DeviceFacts} from '../domain/capabilities';
import {COMMAND_CATALOG, COMMAND_TTL_MS, sanitizeParams} from '../domain/command-catalog';
import {optionalText, plainObject, uuidOf} from '../../common/validation';
import {DISPATCH_QUEUE, DispatchQueue} from './dispatch-queue';

export type CreateCommandInput = {
  deviceId: string;
  type: string;
  params?: Record<string, unknown>;
  idempotencyKey?: string;
  recoveryCaseId?: string;
  /** Typed confirmation for critical commands: "ERASE" followed by the first 8 characters of the device id. */
  confirmation?: string;
  /** The calling device (platform device id), from the `x-current-device-id` header: a device cannot lock itself or start Lost Mode against itself. */
  currentDeviceId?: string;
};

/** Same safety rule as the platform's own command policy (lib/same-device.js): remote lock / Lost Mode / erase are never sent from the target itself. */
const SAME_DEVICE_BLOCKED = new Set(['DeviceLock', 'EnableLostMode', 'RestartDevice', 'EraseDevice', 'PlayLostModeSound']);
/** r7 risk score at which the platform pauses remote commands for review (r7/policy.cjs HIGH_RISK). */
const HIGH_RISK_SCORE = 80;

export function eraseConfirmation(deviceId: string): string {
  return `ERASE ${deviceId.slice(0, 8)}`;
}

export function factsOf(device: ManagedDevice): DeviceFacts {
  const provider = (device.providerState ?? {}) as {managementMode?: string; inLostMode?: boolean};
  return {
    platform: device.platform, ownership: device.ownership, status: device.status, enrollmentState: device.enrollmentState, isSupervised: device.isSupervised,
    androidManagementMode: provider.managementMode === 'DEVICE_OWNER' || provider.managementMode === 'PROFILE_OWNER' ? provider.managementMode : null,
    inLostMode: provider.inLostMode === true || device.status === 'LOST', capabilitiesAt: device.capabilitiesAt,
  };
}

@Injectable()
export class MdmCommandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    @Inject(DISPATCH_QUEUE) private readonly queue: DispatchQueue,
  ) {}

  async create(actor: Actor, raw: CreateCommandInput): Promise<MdmCommand> {
    // Untrusted body: every field is checked before it can reach a query (see common/validation).
    const input: CreateCommandInput = {
      deviceId: uuidOf(raw?.deviceId, 'deviceId'),
      type: typeof raw?.type === 'string' ? raw.type : '',
      params: plainObject(raw?.params, 'params'),
      idempotencyKey: optionalText(raw?.idempotencyKey, 'Idempotency-Key', 80),
      recoveryCaseId: optionalText(raw?.recoveryCaseId, 'recoveryCaseId', 80),
      confirmation: optionalText(raw?.confirmation, 'confirmation', 80),
      currentDeviceId: optionalText(raw?.currentDeviceId, 'currentDeviceId', 80),
    };
    const spec = Object.prototype.hasOwnProperty.call(COMMAND_CATALOG, input.type) ? COMMAND_CATALOG[input.type] : undefined;
    if (!spec) throw new BadRequestException('Unsupported MDM command');
    let params: Record<string, string>;
    try {
      params = sanitizeParams(spec, input.params);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }

    const created = await this.prisma.asTenant(actor.tenantId, async tx => {
      // Idempotent retry: the same key from the same person returns the original command rather than queuing a second action.
      if (input.idempotencyKey) {
        const existing = await tx.mdmCommand.findFirst({where: {tenantId: actor.tenantId, requestedBy: actor.userId, idempotencyKey: input.idempotencyKey}});
        if (existing) return {command: existing, fresh: false};
      }
      // Object-level authorization: the device must be in this tenant AND belong to this account.
      const device = await tx.managedDevice.findFirst({where: {id: input.deviceId, tenantId: actor.tenantId, userId: actor.userId}});
      if (!device) throw new NotFoundException('Device not found');

      const deny = async (code: string, message: string, status = 403): Promise<never> => {
        await this.audit.record(tx, {tenantId: actor.tenantId, deviceId: device.id, actorId: actor.userId, action: `command.${input.type}.request`, outcome: 'DENIED', reason: code});
        throw status === 409 ? new ConflictException({code, message}) : new ForbiddenException({code, message});
      };

      const capability = evaluateCapability(input.type, factsOf(device));
      // A refusal no plan can change (a personal device's privacy boundary, a command the platform does not have) is reported as such,
      // before any "upgrade your plan" prompt that could never actually unlock it.
      if (capability.status === 'blocked_byod' || capability.status === 'unsupported') return deny(`CAPABILITY_${capability.status.toUpperCase()}`, capability.reason ?? 'This action is not available for this device', 409);
      await this.entitlements.assertFeature(actor.userId, spec.feature);
      if (capability.status !== 'available') return deny(`CAPABILITY_${capability.status.toUpperCase()}`, capability.reason ?? 'This action is not available for this device', 409);
      if (spec.risk === 'HIGH' || spec.risk === 'CRITICAL') {
        if (!actor.stepUpVerified) return deny('STEP_UP_REQUIRED', 'Confirm your identity to continue.');
        // The same account/device restrictions as the platform's own command policy: an open ownership dispute freezes remote commands.
        if (device.legacyDeviceId && (await this.openDispute(tx, device.legacyDeviceId))) return deny('OWNERSHIP_DISPUTED', 'Remote commands are paused while an ownership dispute is open');
        // A device with a high platform risk score (r7) is paused for review. Stopping Lost Mode is exempt so an owner is never locked out of undoing it.
        if (input.type !== 'DisableLostMode' && device.legacyDeviceId && (await this.riskScore(tx, device.legacyDeviceId)) >= HIGH_RISK_SCORE) return deny('HIGH_RISK_REVIEW', 'Remote commands are paused for this device while it is under review');
      }
      if (input.currentDeviceId && SAME_DEVICE_BLOCKED.has(input.type) && (input.currentDeviceId === device.id || input.currentDeviceId === device.legacyDeviceId)) {
        return deny('SAME_DEVICE_RESTRICTED', 'Remote security commands cannot be sent from the device they would act on.');
      }
      if (spec.risk === 'CRITICAL' && input.confirmation !== eraseConfirmation(device.id)) return deny('CONFIRMATION_REQUIRED', `Type "${eraseConfirmation(device.id)}" to confirm`, 409);
      if (input.recoveryCaseId && !(await this.ownsRecoveryCase(tx, actor.userId, input.recoveryCaseId))) throw new NotFoundException('Recovery case not found');

      const needsApproval = spec.risk === 'CRITICAL';
      const command = await tx.mdmCommand.create({
        data: {
          tenantId: actor.tenantId, deviceId: device.id, commandUuid: randomUUID(), commandType: input.type, status: needsApproval ? 'AWAITING_APPROVAL' : 'QUEUED', risk: spec.risk,
          payload: {RequestType: input.type, ...params}, requestedBy: actor.userId, approvalRequired: needsApproval, idempotencyKey: input.idempotencyKey, nonce: randomBytes(16).toString('hex'),
          correlationId: randomUUID(), recoveryCaseId: input.recoveryCaseId, expiresAt: new Date(Date.now() + COMMAND_TTL_MS[spec.risk]),
        },
      });
      await this.audit.record(tx, {tenantId: actor.tenantId, deviceId: device.id, actorId: actor.userId, action: `command.${input.type}.request`, outcome: 'ACCEPTED', correlationId: command.correlationId ?? undefined, metadata: {commandUuid: command.commandUuid, risk: spec.risk, approvalRequired: needsApproval}});
      return {command, fresh: true};
    });
    if (created.fresh && created.command.status === 'QUEUED') await this.queue.enqueue(created.command.id);
    return created.command;
  }

  /** Second-person approval for a critical command. The approver must be a different member of the tenant, with a fresh step-up. */
  async decide(actor: Actor, commandIdRaw: string, approved: boolean, reason?: string): Promise<MdmCommand> {
    const commandId = uuidOf(commandIdRaw, 'id');
    if (!actor.stepUpVerified) throw new ForbiddenException({code: 'STEP_UP_REQUIRED', message: 'Confirm your identity to continue.'});
    const result = await this.prisma.asTenant(actor.tenantId, async tx => {
      const command = await tx.mdmCommand.findFirst({where: {id: commandId, tenantId: actor.tenantId}});
      if (!command) throw new NotFoundException('Command not found');
      if (command.status !== 'AWAITING_APPROVAL') throw new ConflictException('This command is not waiting for approval');
      if (command.requestedBy === actor.userId) throw new ForbiddenException({code: 'SELF_APPROVAL', message: 'A command cannot be approved by the person who requested it'});
      const member = await tx.mdmTenantMember.findFirst({where: {tenantId: actor.tenantId, userId: actor.userId}});
      if (!member) throw new ForbiddenException({code: 'NOT_AN_APPROVER', message: 'Only members of this account can approve'});
      if (command.expiresAt <= new Date()) throw new ConflictException('This command has expired');
      await tx.mdmApproval.create({data: {tenantId: actor.tenantId, commandId: command.id, approverId: actor.userId, approved, reason}});
      const next = await tx.mdmCommand.update({where: {id: command.id}, data: approved ? {status: 'QUEUED'} : {status: 'CANCELLED', completedAt: new Date(), errorCode: 'REJECTED'}});
      await this.audit.record(tx, {tenantId: actor.tenantId, deviceId: command.deviceId, actorId: actor.userId, action: `command.${command.commandType}.approval`, outcome: approved ? 'ACCEPTED' : 'DENIED', reason, correlationId: command.correlationId ?? undefined});
      return next;
    });
    if (result.status === 'QUEUED') await this.queue.enqueue(result.id);
    return result;
  }

  async cancel(actor: Actor, commandIdRaw: string): Promise<MdmCommand> {
    const commandId = uuidOf(commandIdRaw, 'id');
    return this.prisma.asTenant(actor.tenantId, async tx => {
      const command = await tx.mdmCommand.findFirst({where: {id: commandId, tenantId: actor.tenantId, requestedBy: actor.userId}});
      if (!command) throw new NotFoundException('Command not found');
      const done = await tx.mdmCommand.updateMany({where: {id: command.id, status: {in: ['QUEUED', 'AWAITING_APPROVAL']}}, data: {status: 'CANCELLED', completedAt: new Date(), errorCode: 'CANCELLED_BY_REQUESTER'}});
      if (done.count === 0) throw new ConflictException('This command has already been sent or finished');
      await this.audit.record(tx, {tenantId: actor.tenantId, deviceId: command.deviceId, actorId: actor.userId, action: `command.${command.commandType}.cancel`, outcome: 'ACCEPTED'});
      return (await tx.mdmCommand.findUniqueOrThrow({where: {id: command.id}}));
    });
  }

  /** The platform's r7 trust score for the linked registered device; 0 when there is none (or no r7 schema yet). */
  private async riskScore(tx: Tx, legacyDeviceId: string): Promise<number> {
    try {
      const rows = await tx.$queryRaw<{score: number | null}[]>`SELECT risk_score AS score FROM r7.device_trust WHERE device_id = ${legacyDeviceId} LIMIT 1`;
      return Number(rows[0]?.score ?? 0);
    } catch {
      return 0;
    }
  }

  private async openDispute(tx: Tx, legacyDeviceId: string): Promise<boolean> {
    try {
      const rows = await tx.$queryRaw<{n: number}[]>`SELECT 1 AS n FROM device_ownership_disputes WHERE "existingDeviceId" = ${legacyDeviceId} AND UPPER(status) IN ('OPEN','REVIEW') LIMIT 1`;
      return rows.length > 0;
    } catch {
      return false; // the platform table may not exist in a fresh database; there is then no dispute
    }
  }

  private async ownsRecoveryCase(tx: Tx, userId: string, caseId: string): Promise<boolean> {
    try {
      const rows = await tx.$queryRaw<{n: number}[]>`SELECT 1 AS n FROM recovery_cases WHERE id::text = ${caseId} AND COALESCE(to_jsonb(recovery_cases)->>'userId', to_jsonb(recovery_cases)->>'user_id') = ${userId} LIMIT 1`;
      return rows.length > 0;
    } catch {
      return false;
    }
  }
}

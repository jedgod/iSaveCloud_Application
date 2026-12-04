import {Injectable, Optional} from '@nestjs/common';
import type {MdmCommand} from '../../generated/client';
import {AuditService} from '../../common/audit.service';
import {OutboxService} from '../../common/outbox.service';
import {PrismaService, ProviderEventLeaseFence, Tx} from '../../common/prisma.service';
import {MetricsService} from '../../ops/metrics.service';

export type DeviceResult =
  | {kind: 'acknowledged'; response?: Record<string, unknown>}
  | {kind: 'error'; errorCode?: string; errorMessage?: string; response?: Record<string, unknown>}
  | {kind: 'not_now'};

/** A terminal result waiting to be counted once its transaction has committed. */
type ResultMetric = {platform: string; command: string; outcome: string};

/** Commands whose outcome the Recovery pipeline must hear about even when no recovery case id was supplied. */
const RECOVERY_RELEVANT = new Set(['EnableLostMode', 'DisableLostMode', 'DeviceLock', 'EraseDevice', 'PlayLostModeSound']);
export const RECOVERY_TOPIC = 'recovery.command_result';

/**
 * The single place a command changes state after it is queued. Rules enforced here (and backed by a DB trigger):
 *  - only a validated device/provider result can move a command to ACKNOWLEDGED; queue acceptance or an APNs 200 never does;
 *  - terminal states are final, so a replayed or late response is ignored;
 *  - the state change, its audit row and the platform event commit in one transaction.
 */
@Injectable()
export class CommandLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    // Optional so tests and tools can build the lifecycle without the metrics module; production always has it (OpsModule is global).
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  /** Hands the oldest due command to a device that has just checked in. Atomic: two simultaneous check-ins cannot both receive it. */
  async claimNext(tenantId: string, deviceId: string, now = new Date()): Promise<MdmCommand | null> {
    const pending: ResultMetric[] = [];
    const claimed = await this.prisma.asTenant(tenantId, async tx => {
      pending.length = 0; // a retried transaction must not double-collect
      for (;;) {
        const candidate = await tx.mdmCommand.findFirst({
          where: {deviceId, status: 'QUEUED', OR: [{nextAttemptAt: null}, {nextAttemptAt: {lte: now}}]},
          orderBy: {queuedAt: 'asc'},
        });
        if (!candidate) return null;
        if (candidate.expiresAt <= now) {
          await this.finish(tx, candidate, 'EXPIRED', {errorCode: 'EXPIRED', errorMessage: 'Not delivered before it expired'}, pending);
          continue;
        }
        const taken = await tx.mdmCommand.updateMany({where: {id: candidate.id, status: 'QUEUED'}, data: {status: 'SENT', sentAt: now, attempts: {increment: 1}}});
        if (taken.count === 1) return {...candidate, status: 'SENT', sentAt: now} as MdmCommand;
      }
    });
    this.count(pending);
    return claimed;
  }

  /** Applies a result reported by the device (Apple) or provider (Android). Returns false when it was ignored as a replay or an unknown command. */
  async applyResult(tenantId: string, deviceId: string, commandUuid: string, result: DeviceResult, now = new Date(), eventLease?: ProviderEventLeaseFence): Promise<boolean> {
    const pending: ResultMetric[] = [];
    const persist = async (tx: Tx) => {
      pending.length = 0; // a retried transaction must not double-collect
      // The command must belong to THIS device. A device cannot complete another device's command by guessing its UUID.
      const command = await tx.mdmCommand.findFirst({where: {commandUuid, deviceId}});
      if (!command) return false;
      if (!['SENT', 'DISPATCHING'].includes(command.status)) return false; // replay or late response: terminal states are final
      if (result.kind === 'not_now') {
        await tx.mdmCommand.update({where: {id: command.id}, data: {status: 'QUEUED', nextAttemptAt: new Date(now.getTime() + 5 * 60_000)}});
        return true; // requeued, not a result: nothing is counted
      }
      if (result.kind === 'acknowledged') {
        await this.finish(tx, command, 'ACKNOWLEDGED', {response: result.response}, pending);
        await this.applyDeviceEffects(tx, command, now);
        return true;
      }
      await this.finish(tx, command, 'ERROR', {errorCode: result.errorCode, errorMessage: result.errorMessage, response: result.response}, pending);
      return true;
    };
    const accepted = eventLease
      ? await this.prisma.asTenantWithEventLease(tenantId, eventLease, persist)
      : await this.prisma.asTenant(tenantId, persist);
    this.count(pending);
    return accepted;
  }

  /** Marks queued commands past their expiry; returns how many. Run on a schedule so a stale lock or erase can never fire late. */
  async expireDue(now = new Date()): Promise<number> {
    const pending: ResultMetric[] = [];
    const expired = await this.prisma.asSystem(async tx => {
      pending.length = 0; // a retried transaction must not double-collect
      const due = await tx.mdmCommand.findMany({where: {status: {in: ['QUEUED', 'AWAITING_APPROVAL', 'DISPATCHING', 'SENT']}, expiresAt: {lte: now}}, take: 200});
      for (const command of due) {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${command.tenantId}, true)`;
        await this.finish(tx, command, 'EXPIRED', {errorCode: 'EXPIRED', errorMessage: 'Expired before a device result was received'}, pending);
      }
      return due.length;
    });
    this.count(pending);
    return expired;
  }

  /** Increments the result counter. Called only AFTER the transaction that changed the rows has committed, so a rollback never leaves a phantom count. */
  private count(pending: ResultMetric[]): void {
    if (!this.metrics) return;
    for (const item of pending) this.metrics.commandResults.inc(item);
  }

  private async finish(tx: Tx, command: MdmCommand, status: 'ACKNOWLEDGED' | 'ERROR' | 'EXPIRED' | 'CANCELLED', detail: {response?: Record<string, unknown>; errorCode?: string; errorMessage?: string}, pending: ResultMetric[] = []) {
    const done = await tx.mdmCommand.updateMany({
      where: {id: command.id, status: {notIn: ['ACKNOWLEDGED', 'ERROR', 'EXPIRED', 'CANCELLED']}},
      data: {status, completedAt: new Date(), response: (detail.response as object) ?? undefined, errorCode: detail.errorCode?.slice(0, 80), errorMessage: detail.errorMessage?.slice(0, 300)},
    });
    if (done.count === 0) return;
    // Recorded only when the guarded transition actually happened (a replayed or late result changes nothing), but INCREMENTED by the
    // caller after commit. Labels are platform, command type and outcome only; no device or tenant identifiers.
    if (this.metrics) {
      const device = await tx.managedDevice.findUnique({where: {id: command.deviceId}, select: {platform: true}});
      pending.push({platform: device?.platform ?? 'UNKNOWN', command: command.commandType, outcome: status});
    }
    await this.audit.record(tx, {tenantId: command.tenantId, deviceId: command.deviceId, actorId: 'device', action: `command.${command.commandType}`, outcome: status === 'ACKNOWLEDGED' ? 'SUCCEEDED' : 'FAILED', reason: detail.errorCode, correlationId: command.correlationId ?? command.commandUuid, metadata: {commandUuid: command.commandUuid, status}});
    if (command.recoveryCaseId || RECOVERY_RELEVANT.has(command.commandType)) {
      const device = await tx.managedDevice.findUnique({where: {id: command.deviceId}, select: {legacyDeviceId: true, userId: true}});
      await this.outbox.enqueue(tx, {
        tenantId: command.tenantId,
        topic: RECOVERY_TOPIC,
        dedupeKey: `cmd-result:${command.commandUuid}`,
        payload: {
          commandUuid: command.commandUuid, commandType: command.commandType, status, deviceId: command.deviceId, legacyDeviceId: device?.legacyDeviceId ?? null,
          userId: device?.userId ?? null, recoveryCaseId: command.recoveryCaseId ?? null, errorCode: detail.errorCode ?? null, occurredAt: new Date().toISOString(),
        },
      });
    }
  }

  private async applyDeviceEffects(tx: Tx, command: MdmCommand, now: Date) {
    // State follows the acknowledged result, never the request: a queued Lost Mode does not make the device LOST.
    if (command.commandType === 'EnableLostMode') await tx.managedDevice.update({where: {id: command.deviceId}, data: {status: 'LOST', lostModeAt: now}});
    else if (command.commandType === 'DisableLostMode') await tx.managedDevice.update({where: {id: command.deviceId}, data: {status: 'ACTIVE', lostModeAt: null}});
    else if (command.commandType === 'EraseDevice' || command.commandType === 'RetireDevice') await tx.managedDevice.update({where: {id: command.deviceId}, data: {status: 'RETIRING'}});
  }
}

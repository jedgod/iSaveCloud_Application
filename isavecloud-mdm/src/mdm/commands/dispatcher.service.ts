import {Inject, Injectable, Logger, Optional} from '@nestjs/common';
import type {AppleMdmServer, ManagedDevice, MdmCommand} from '../../generated/client';
import {AuditService} from '../../common/audit.service';
import {SecretCipher} from '../../common/crypto/secret-cipher';
import {PrismaService} from '../../common/prisma.service';
import {SECRET_PROVIDER, SecretProvider} from '../../common/secrets/secret-provider';
import {EntitlementsService} from '../../entitlements/entitlements.service';
import {evaluateCapability} from '../domain/capabilities';
import {COMMAND_CATALOG} from '../domain/command-catalog';
import {APNS_TRANSPORT, ApnsTransport, classifyApns} from '../apple/apns.client';
import {AndroidMdmService} from '../android/android-mdm.service';
import {MetricsService} from '../../ops/metrics.service';
import {CommandLifecycleService} from './command-lifecycle.service';
import {factsOf} from './commands.service';

export class RetryableDispatchError extends Error {}

/**
 * Sends a queued command toward its device. Everything that was true when the command was queued is checked AGAIN here
 * (subscription, capability, account state): a lock requested before a downgrade or before the device left management must not fire later.
 * "Dispatched" is not "done": Apple needs the device to connect and answer, Android needs the provider's operation result.
 */
@Injectable()
export class DispatcherService {
  private readonly logger = new Logger(DispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly lifecycle: CommandLifecycleService,
    private readonly audit: AuditService,
    private readonly cipher: SecretCipher,
    private readonly android: AndroidMdmService,
    @Inject(APNS_TRANSPORT) private readonly apns: ApnsTransport,
    @Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider,
    // Optional so tests and tools can build the dispatcher without the metrics module; production always has it (OpsModule is global).
    @Optional() private readonly metrics?: MetricsService,
  ) {}

  /** Throws RetryableDispatchError for failures worth retrying; every other outcome is recorded on the command and returns normally. */
  async dispatch(commandId: string, now = new Date()): Promise<void> {
    const loaded = await this.prisma.asSystem(tx => tx.mdmCommand.findUnique({where: {id: commandId}, include: {device: {include: {appleServer: true}}}}));
    if (!loaded || loaded.status !== 'QUEUED') return; // already sent, cancelled, expired or finished: nothing to do (idempotent)
    const {device, ...command} = loaded;
    if (command.expiresAt <= now) return void (await this.fail(command, 'EXPIRED', 'Expired before it could be sent', 'EXPIRED'));

    const spec = COMMAND_CATALOG[command.commandType];
    const recheck = await this.recheck(command, device, spec?.feature, now);
    if (recheck) return void (await this.fail(command, recheck.code, recheck.message));

    if (device.platform === 'ANDROID') {
      try {
        await this.android.dispatch(command, device);
      } catch (error) {
        this.recordProviderError('ANDROID', error instanceof RetryableDispatchError ? 'ANDROID_RETRYABLE' : 'ANDROID_PROVIDER_ERROR');
        if (error instanceof RetryableDispatchError) throw error;
        // Provider/transport errors (network, 5xx, quota) are retried; the queue gives up after its bounded attempts.
        throw new RetryableDispatchError((error as Error).message);
      }
      return;
    }
    await this.wakeApple(command, device, device.appleServer);
  }

  /** Provider error counters carry only the provider and a fixed error category, never identifiers or provider messages. */
  private recordProviderError(provider: 'APPLE' | 'ANDROID', errorType: string): void {
    this.metrics?.providerErrors.inc({provider, error_type: errorType.slice(0, 64)});
  }

  private async recheck(command: MdmCommand, device: ManagedDevice, feature: string | undefined, now: Date): Promise<{code: string; message: string} | null> {
    if (!feature) return {code: 'UNSUPPORTED_COMMAND', message: 'Unknown command'};
    try {
      await this.entitlements.assertFeature(device.userId, feature);
    } catch {
      return {code: 'ENTITLEMENT_LOST', message: 'The subscription no longer includes this action'};
    }
    const account = await this.prisma.$queryRaw<{ok: boolean}[]>`SELECT (account_deleted_at IS NULL AND COALESCE(operations_suspended,false) = false) AS ok FROM users WHERE id = ${device.userId}`;
    if (!account[0]?.ok) return {code: 'ACCOUNT_RESTRICTED', message: 'The account can no longer send commands'};
    // DeviceInformation is how stale state gets refreshed, so it must not be blocked by staleness itself.
    if (command.commandType !== 'DeviceInformation') {
      const capability = evaluateCapability(command.commandType, factsOf(device), now);
      if (capability.status !== 'available' && capability.status !== 'stale') return {code: `CAPABILITY_${capability.status.toUpperCase()}`, message: capability.reason ?? 'No longer available for this device'};
    }
    return null;
  }

  private async wakeApple(command: MdmCommand, device: ManagedDevice, server: AppleMdmServer | null): Promise<void> {
    if (!device.pushTokenEnc || !device.pushMagicEnc || !device.topic || !server) return void (await this.fail(command, 'DEVICE_NOT_REACHABLE', 'The device has not registered for push notifications'));
    const [token, magic, cert, key] = await Promise.all([
      this.cipher.decrypt(device.pushTokenEnc), this.cipher.decrypt(device.pushMagicEnc), this.secrets.resolve(server.apnsCertificateRef), this.secrets.resolve(server.apnsKeyRef),
    ]);
    const result = await this.apns.push({deviceToken: token, topic: device.topic, pushMagic: magic, cert, key, sandbox: process.env.APNS_SANDBOX === 'true'});
    const outcome = classifyApns(result);
    // The command stays QUEUED: the device pulls it on its next connection. A push 200 only means APNs accepted the wake-up.
    await this.prisma.asTenant(command.tenantId, async tx => {
      await tx.mdmCommand.updateMany({where: {id: command.id, status: 'QUEUED'}, data: {attempts: {increment: 1}, lastWakeAt: new Date()}});
      await this.audit.record(tx, {tenantId: command.tenantId, deviceId: device.id, actorId: 'system', action: 'apns.wake', outcome: outcome === 'accepted' ? 'SUCCEEDED' : 'FAILED', reason: outcome === 'accepted' ? undefined : result.reason ?? String(result.status), correlationId: command.correlationId ?? undefined});
    });
    if (outcome === 'retry') {
      this.recordProviderError('APPLE', 'APNS_RETRY');
      throw new RetryableDispatchError(`APNs ${result.status} ${result.reason ?? ''}`.trim());
    }
    if (outcome === 'device_gone') {
      this.recordProviderError('APPLE', 'APNS_DEVICE_GONE');
      await this.prisma.asTenant(device.tenantId, tx => tx.managedDevice.update({where: {id: device.id}, data: {status: 'NONCOMPLIANT', pushTokenEnc: null, pushMagicEnc: null}}));
      return void (await this.fail(command, 'DEVICE_UNREACHABLE', 'APNs reports the device token is no longer valid'));
    }
    if (outcome === 'rejected') this.recordProviderError('APPLE', 'APNS_REJECTED');
    if (outcome === 'rejected') return void (await this.fail(command, 'APNS_REJECTED', `APNs rejected the wake-up (${result.reason ?? result.status}). The MDM push certificate or topic needs attention.`));
  }

  /** Terminal failure recorded on the command (and queued for the Recovery pipeline when it is a recovery action). */
  async fail(command: MdmCommand, code: string, message: string, status: 'ERROR' | 'EXPIRED' = 'ERROR'): Promise<void> {
    await this.prisma.asTenant(command.tenantId, async tx => {
      // A queued command can only reach a terminal state through the lifecycle's guarded update.
      await tx.mdmCommand.updateMany({where: {id: command.id, status: 'QUEUED'}, data: {status: 'DISPATCHING'}});
    });
    await this.lifecycle.applyResult(command.tenantId, command.deviceId, command.commandUuid, status === 'EXPIRED' ? {kind: 'error', errorCode: 'EXPIRED', errorMessage: message} : {kind: 'error', errorCode: code, errorMessage: message});
  }

  /** The dead-letter handler: BullMQ calls this once its attempts are exhausted. */
  async deadLetter(commandId: string, reason: string): Promise<void> {
    const command = await this.prisma.asSystem(tx => tx.mdmCommand.findUnique({where: {id: commandId}}));
    if (command && ['QUEUED', 'DISPATCHING'].includes(command.status)) await this.fail(command, 'DISPATCH_FAILED', reason.slice(0, 200));
    this.logger.warn(`Command ${commandId} dead-lettered`);
  }
}

import {BadRequestException, ForbiddenException, HttpException, Inject, Injectable, Logger, ServiceUnavailableException} from '@nestjs/common';
import type {AndroidEnterpriseConfig, ManagedDevice, MdmCommand} from '../../generated/client';
import {createHash, randomUUID} from 'crypto';
import {hostname} from 'os';
import {AuditService} from '../../common/audit.service';
import {OutboxService} from '../../common/outbox.service';
import {PrismaService, ProviderEventLeaseFence, Tx} from '../../common/prisma.service';
import {EntitlementsService} from '../../entitlements/entitlements.service';
import {CommandLifecycleService} from '../commands/command-lifecycle.service';
import {enrollmentAllowedFor} from '../domain/command-catalog';
import {CONSENT_VERSION, consentText} from '../apple/enrollment-profile';
import {AMAPI_FACTORY, AmapiDevice, AmapiFactory, AndroidManagementPort} from './amapi.port';
import {AndroidEventLeaseService} from './android-event-lease.service';
import {baselinePolicy, POLICY_IDS, reconcileState, safeProviderState} from './android-policy';

export const TRUST_TOPIC = 'device.trust';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const ENROLLMENT_TTL_SECONDS = 30 * 60;
const EVENT_WORKER_ID = `${hostname()}:${process.pid}:${randomUUID()}`;

export type AndroidEnrollmentRequest = {ownership: 'PERSONAL' | 'COMPANY'; enrollmentType: 'ANDROID_WORK_PROFILE' | 'ANDROID_FULLY_MANAGED'; consentVersion?: string};

@Injectable()
export class AndroidMdmService {
  private readonly logger = new Logger(AndroidMdmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly entitlements: EntitlementsService,
    private readonly lifecycle: CommandLifecycleService,
    @Inject(AMAPI_FACTORY) private readonly amapi: AmapiFactory,
    private readonly eventLeases: AndroidEventLeaseService,
  ) {}

  /** Enterprise binding changes the management authority for every device in a tenant, so approvers cannot perform it. */
  private async requireTenantOwner(actor: {userId: string; tenantId: string}) {
    const member = await this.prisma.asTenant(actor.tenantId, tx => tx.mdmTenantMember.findFirst({
      where: {tenantId: actor.tenantId, userId: actor.userId},
      select: {role: true},
    }));
    if (member?.role !== 'OWNER') throw new ForbiddenException('Only the tenant owner can configure Android Enterprise.');
  }

  // --------------------------------------------------------------------------- enterprise binding (company admin, once per tenant)

  async startEnterpriseSignup(actor: {userId: string; tenantId: string}) {
    await this.requireTenantOwner(actor);
    const client = await this.client(actor.tenantId, true);
    const project = process.env.ANDROID_GCP_PROJECT_ID;
    if (!project) throw new ServiceUnavailableException('ANDROID_GCP_PROJECT_ID is not configured');
    const url = await client.createSignupUrl(project, `${process.env.APP_BASE_URL ?? ''}/devices/managed?android=bound`);
    await this.prisma.asTenant(actor.tenantId, tx => this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'android.signup_started', outcome: 'ACCEPTED'}));
    return url;
  }

  async completeEnterpriseSignup(actor: {userId: string; tenantId: string}, input: {signupUrlName: string; enterpriseToken: string}) {
    await this.requireTenantOwner(actor);
    const project = process.env.ANDROID_GCP_PROJECT_ID;
    const serviceAccountRef = process.env.ANDROID_SERVICE_ACCOUNT_SECRET_REF;
    if (!project || !serviceAccountRef) throw new ServiceUnavailableException('Android Enterprise is not configured on this deployment');
    const client = await this.amapi(serviceAccountRef);
    const enterprise = await client.createEnterprise(project, input.signupUrlName, input.enterpriseToken, process.env.ANDROID_PUBSUB_TOPIC);
    await this.prisma.asTenant(actor.tenantId, async tx => {
      await tx.androidEnterpriseConfig.upsert({
        where: {tenantId: actor.tenantId},
        create: {tenantId: actor.tenantId, enterpriseName: enterprise.name, serviceAccountRef, pubSubTopic: process.env.ANDROID_PUBSUB_TOPIC},
        update: {enterpriseName: enterprise.name, serviceAccountRef, pubSubTopic: process.env.ANDROID_PUBSUB_TOPIC, enabled: true},
      });
      await this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'android.enterprise_bound', outcome: 'SUCCEEDED'});
    });
    return {enterpriseName: enterprise.name};
  }

  // --------------------------------------------------------------------------- enrollment

  async createEnrollment(actor: {userId: string; tenantId: string}, request: AndroidEnrollmentRequest) {
    const refusal = enrollmentAllowedFor(request.ownership, request.enrollmentType, 'ANDROID');
    if (refusal) throw new BadRequestException(refusal);
    await this.entitlements.assertFeature(actor.userId, request.ownership === 'PERSONAL' ? 'device.enrollment.personal' : 'device.enrollment.company');
    if (request.ownership === 'PERSONAL' && request.consentVersion !== CONSENT_VERSION) {
      throw new BadRequestException({code: 'CONSENT_REQUIRED', message: 'Accept the current management disclosure to continue', consentVersion: CONSENT_VERSION, consentText: consentText('PERSONAL')});
    }
    const count = await this.prisma.asTenant(actor.tenantId, tx => tx.managedDevice.count({where: {userId: actor.userId, status: {notIn: ['RETIRED']}}}));
    await this.entitlements.assertDeviceCapacity(actor.userId, count);

    const {client, config} = await this.clientAndConfig(actor.tenantId);
    const policy = baselinePolicy(request.enrollmentType);
    const policyId = POLICY_IDS[request.enrollmentType];
    const upserted = await client.upsertPolicy(config.enterpriseName, policyId, policy);

    const sessionId = randomUUID();
    const token = await client.createEnrollmentToken(config.enterpriseName, {
      policyName: upserted.name, durationSeconds: ENROLLMENT_TTL_SECONDS, oneTimeOnly: true,
      allowPersonalUsage: request.ownership === 'PERSONAL' ? 'PERSONAL_USAGE_ALLOWED' : 'PERSONAL_USAGE_DISALLOWED',
      // The session id comes back on the device resource, which is how a device is tied to the person and ownership choice that created it.
      additionalData: sessionId,
    });
    const expiresAt = new Date(Date.now() + ENROLLMENT_TTL_SECONDS * 1000);
    await this.prisma.asTenant(actor.tenantId, async tx => {
      await tx.mdmEnrollmentSession.create({
        data: {
          id: sessionId, tenantId: actor.tenantId, userId: actor.userId, platform: 'ANDROID', ownership: request.ownership, enrollmentType: request.enrollmentType, tokenHash: sha256(token.value), expiresAt,
          consentVersion: request.ownership === 'PERSONAL' ? CONSENT_VERSION : null, consentedAt: request.ownership === 'PERSONAL' ? new Date() : null,
        },
      });
      await this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'enrollment.android.created', outcome: 'ACCEPTED', metadata: {ownership: request.ownership, enrollmentType: request.enrollmentType}});
    });
    return {qrCode: token.qrCode, enrollmentToken: token.value, expiresAt, ownership: request.ownership, disclosure: consentText(request.ownership)};
  }

  // --------------------------------------------------------------------------- provider events (Pub/Sub) and readback

  /** Entry point for a decoded Pub/Sub notification. Returns false if it was a duplicate. */
  async handleNotification(messageId: string, attributes: Record<string, string>, data: unknown): Promise<boolean> {
    const type = attributes['notificationType'];
    const enterprise = attributes['enterprise'] ?? (data as {name?: string})?.name?.split('/devices/')[0];
    const claim = await this.eventLeases.claim(messageId, type || 'UNKNOWN', EVENT_WORKER_ID);
    if (claim.state === 'PROCESSED' || claim.state === 'DEAD_LETTER') return false;
    if (claim.state !== 'CLAIMED') {
      // A 5xx asks Pub/Sub to redeliver after the durable backoff/lease window.
      throw new ServiceUnavailableException({code: 'ANDROID_EVENT_NOT_CLAIMED', state: claim.state});
    }
    try {
      await this.eventLeases.withHeartbeat(claim.lease, async () => {
        if (type === 'COMMAND' || (data as {done?: boolean})?.done !== undefined) {
          await this.onOperation(enterprise, data as {name?: string; done?: boolean; error?: {code?: number; message?: string}}, claim.lease);
        } else if (type === 'ENROLLMENT' || type === 'STATUS_REPORT') {
          await this.reconcile(enterprise, data as AmapiDevice, claim.lease);
        }
      });
      await this.eventLeases.complete(claim.lease);
      return true;
    } catch (error) {
      const status = await this.eventLeases.fail(claim.lease, error, this.isRetryableNotificationError(error));
      if (status === 'DEAD_LETTER') return false;
      throw new ServiceUnavailableException({code: status === 'LEASE_LOST' ? 'ANDROID_EVENT_LEASE_LOST' : 'ANDROID_EVENT_RETRY_SCHEDULED'});
    }
  }

  private isRetryableNotificationError(error: unknown): boolean {
    if (error instanceof HttpException) {
      const status = error.getStatus();
      return status === 429 || status >= 500;
    }
    return true;
  }

  async reconcile(enterpriseName: string | undefined, remote: AmapiDevice, lease?: ProviderEventLeaseFence): Promise<ManagedDevice | null> {
    if (!remote?.name) return null;
    const config = await this.configForEnterprise(enterpriseName ?? remote.name.split('/devices/')[0]);
    if (!config) {
      this.logger.warn('Notification for an enterprise that is not bound to any tenant');
      return null;
    }
    const tenantId = config.tenantId;
    const persist = async (tx: Tx) => {
      let device = await tx.managedDevice.findFirst({where: {platform: 'ANDROID', externalId: remote.name}});
      if (!device) {
        const session = remote.enrollmentTokenData ? await tx.mdmEnrollmentSession.findFirst({where: {id: remote.enrollmentTokenData, tenantId, platform: 'ANDROID', consumedAt: null, expiresAt: {gt: new Date()}}}) : null;
        if (!session) {
          await this.audit.record(tx, {tenantId, actorId: 'provider', action: 'android.unknown_device', outcome: 'DENIED', reason: 'no valid enrollment session', metadata: {device: remote.name}});
          return null;
        }
        await tx.mdmEnrollmentSession.update({where: {id: session.id}, data: {consumedAt: new Date()}});
        device = await tx.managedDevice.create({
          data: {tenantId, userId: session.userId, platform: 'ANDROID', ownership: session.ownership, enrollmentType: session.enrollmentType, externalId: remote.name, androidResourceName: remote.name, status: 'ENROLLING', enrollmentState: 'PROVISIONING_PENDING'},
        });
        await tx.mdmEnrollmentSession.update({where: {id: session.id}, data: {deviceId: device.id}});
        await this.audit.record(tx, {tenantId, deviceId: device.id, actorId: 'provider', action: 'android.enrolled', outcome: 'SUCCEEDED'});
      }
      const desired = await this.desiredPolicy(config, device);
      const result = reconcileState(device, remote, desired);
      const company = device.ownership === 'COMPANY';
      const before = device.enrollmentState;
      const reportedAt = remote.lastStatusReportTime ? new Date(remote.lastStatusReportTime) : null;
      const lastStatusReportTime = reportedAt && Number.isFinite(reportedAt.getTime()) ? reportedAt : null;
      const updated = await tx.managedDevice.update({
        where: {id: device.id},
        data: {
          enrollmentState: result.enrollmentState, status: result.status, capabilitiesAt: lastStatusReportTime, lastCheckinAt: lastStatusReportTime,
          // Minimised: hardware identifiers only for company-owned devices; nothing personal is read into the database for BYOD.
          model: remote.hardwareInfo?.model, manufacturer: remote.hardwareInfo?.manufacturer, serialNumber: company ? remote.hardwareInfo?.serialNumber : null,
          osVersion: remote.softwareInfo?.androidVersion, isSupervised: false, providerState: safeProviderState(remote) as object,
        },
      });
      if (result.mismatch) await this.audit.record(tx, {tenantId, deviceId: device.id, actorId: 'provider', action: 'android.state_mismatch', outcome: 'DENIED', reason: result.mismatch});
      if (before !== result.enrollmentState) {
        await this.audit.record(tx, {tenantId, deviceId: device.id, actorId: 'provider', action: `android.enrollment_state.${result.enrollmentState}`, outcome: 'SUCCEEDED', metadata: {from: before}});
        await this.outbox.enqueue(tx, {
          tenantId, topic: TRUST_TOPIC, dedupeKey: `trust:${device.id}:${result.enrollmentState}:${Math.floor(Date.now() / 1000)}`,
          payload: {deviceId: device.id, legacyDeviceId: device.legacyDeviceId, userId: device.userId, platform: 'ANDROID', enrollmentState: result.enrollmentState, deviceOwnerVerified: company && remote.managementMode === 'DEVICE_OWNER' && result.enrollmentState === 'POLICY_VERIFIED', occurredAt: new Date().toISOString()},
        });
      }
      return updated;
    };
    return lease ? this.prisma.asTenantWithEventLease(tenantId, lease, persist) : this.prisma.asTenant(tenantId, persist);
  }

  private async onOperation(enterprise: string | undefined, operation: {name?: string; done?: boolean; error?: {code?: number; message?: string}}, lease?: ProviderEventLeaseFence) {
    if (!operation.name || !operation.done) return;
    const command = await this.prisma.asSystem(tx => tx.mdmCommand.findFirst({where: {providerOperation: operation.name}}));
    if (!command) return;
    await this.lifecycle.applyResult(
      command.tenantId, command.deviceId, command.commandUuid,
      operation.error ? {kind: 'error', errorCode: String(operation.error.code ?? 'PROVIDER_ERROR'), errorMessage: operation.error.message} : {kind: 'acknowledged', response: {operation: operation.name}}, new Date(), lease,
    );
  }

  // --------------------------------------------------------------------------- command dispatch (called by the worker)

  /** Sends one queued command to the provider. SENT means the provider accepted it; ACKNOWLEDGED comes only from the device result. */
  async dispatch(command: MdmCommand, device: ManagedDevice): Promise<void> {
    if (!device.androidResourceName) throw new Error('Device has no provider resource name');
    // Claim the command first: only one worker may send it, and the lifecycle only accepts results for commands that are in flight.
    const claimed = await this.prisma.asTenant(command.tenantId, tx => tx.mdmCommand.updateMany({where: {id: command.id, status: 'QUEUED'}, data: {status: 'DISPATCHING', attempts: {increment: 1}}}));
    if (claimed.count !== 1) return;
    const {client, config} = await this.clientAndConfig(device.tenantId);
    const p = (command.payload ?? {}) as Record<string, string | undefined>;
    const name = device.androidResourceName;
    switch (command.commandType) {
      case 'DeviceInformation': {
        const remote = await client.getDevice(name);
        await this.reconcile(config.enterpriseName, remote);
        await this.lifecycle.applyResult(device.tenantId, device.id, command.commandUuid, {kind: 'acknowledged'});
        return;
      }
      case 'DeviceLock': return this.issue(command, client, name, {type: 'LOCK'});
      case 'RestartDevice': return this.issue(command, client, name, {type: 'REBOOT'});
      case 'EnableLostMode':
        return this.issue(command, client, name, {
          type: 'START_LOST_MODE',
          params: {startLostModeParams: {lostMessage: {localizedMessages: {}, defaultMessage: p['message'] ?? ''}, ...(p['phoneNumber'] ? {lostPhoneNumber: {localizedMessages: {}, defaultMessage: p['phoneNumber']}} : {})}},
        });
      case 'DisableLostMode': return this.issue(command, client, name, {type: 'STOP_LOST_MODE'});
      case 'RetireDevice':
        // Selective: deleting a work-profile device removes the work profile and managed data, not the person's personal side.
        await client.deleteDevice(name, device.ownership === 'COMPANY' ? ['WIPE_DATA_FLAG_PRESERVE_RESET_PROTECTION_DATA'] : []);
        return this.markSentAwaitingProvider(command);
      case 'EraseDevice':
        if (device.ownership !== 'COMPANY') throw new ForbiddenException('A full erase is never sent to a personally owned device');
        await client.deleteDevice(name, []);
        return this.markSentAwaitingProvider(command);
      default:
        throw new BadRequestException(`Unsupported Android command ${command.commandType}`);
    }
  }

  private async issue(command: MdmCommand, client: AndroidManagementPort, deviceName: string, spec: {type: string; params?: Record<string, unknown>}) {
    const operation = await client.issueCommand(deviceName, {...spec, duration: `${Math.max(60, Math.floor((command.expiresAt.getTime() - Date.now()) / 1000))}s`});
    await this.prisma.asTenant(command.tenantId, tx => tx.mdmCommand.updateMany({where: {id: command.id, status: {in: ['QUEUED', 'DISPATCHING']}}, data: {status: 'SENT', sentAt: new Date(), providerOperation: operation.name}}));
    if (operation.done) await this.lifecycle.applyResult(command.tenantId, command.deviceId, command.commandUuid, operation.error ? {kind: 'error', errorCode: String(operation.error.code ?? 'PROVIDER_ERROR'), errorMessage: operation.error.message} : {kind: 'acknowledged'});
  }

  private async markSentAwaitingProvider(command: MdmCommand) {
    await this.prisma.asTenant(command.tenantId, tx => tx.mdmCommand.updateMany({where: {id: command.id, status: {in: ['QUEUED', 'DISPATCHING']}}, data: {status: 'SENT', sentAt: new Date()}}));
  }

  /** Poll fallback for operations whose Pub/Sub notification never arrived. Safe to run repeatedly. */
  async pollOpenOperations(limit = 50): Promise<number> {
    const open = await this.prisma.asSystem(tx => tx.mdmCommand.findMany({where: {status: 'SENT', providerOperation: {not: null}, device: {platform: 'ANDROID'}}, include: {device: true}, take: limit}));
    let completed = 0;
    for (const command of open) {
      try {
        const {client} = await this.clientAndConfig(command.tenantId);
        const op = await client.getOperation(command.providerOperation as string);
        if (!op.done) continue;
        await this.lifecycle.applyResult(command.tenantId, command.deviceId, command.commandUuid, op.error ? {kind: 'error', errorCode: String(op.error.code ?? 'PROVIDER_ERROR'), errorMessage: op.error.message} : {kind: 'acknowledged'});
        completed++;
      } catch (error) {
        this.logger.warn(`Operation poll failed for command ${command.id}: ${(error as Error).message}`);
      }
    }
    return completed;
  }

  // --------------------------------------------------------------------------- helpers

  private async configForEnterprise(enterpriseName: string): Promise<AndroidEnterpriseConfig | null> {
    return this.prisma.asSystem(tx => tx.androidEnterpriseConfig.findFirst({where: {enterpriseName, enabled: true}}));
  }

  private async desiredPolicy(config: AndroidEnterpriseConfig, device: ManagedDevice) {
    const kind = device.enrollmentType as keyof typeof POLICY_IDS;
    return {name: `${config.enterpriseName}/policies/${POLICY_IDS[kind]}`};
  }

  private async clientAndConfig(tenantId: string): Promise<{client: AndroidManagementPort; config: AndroidEnterpriseConfig}> {
    const config = await this.prisma.asTenant(tenantId, tx => tx.androidEnterpriseConfig.findFirst({where: {tenantId, enabled: true}}));
    if (!config) throw new ServiceUnavailableException({code: 'ANDROID_ENTERPRISE_NOT_BOUND', message: 'Android Enterprise is not set up for this account yet.'});
    return {client: await this.amapi(config.serviceAccountRef), config};
  }

  private async client(_tenantId: string, _allowUnbound: boolean): Promise<AndroidManagementPort> {
    const ref = process.env.ANDROID_SERVICE_ACCOUNT_SECRET_REF;
    if (!ref) throw new ServiceUnavailableException('Android Enterprise is not configured on this deployment');
    return this.amapi(ref);
  }
}

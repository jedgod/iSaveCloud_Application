import {BadRequestException, ForbiddenException, HttpException, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException} from '@nestjs/common';
import type {AppleMdmServer, ManagedDevice, MdmCommand} from '../../generated/client';
import {createHash, randomBytes, randomUUID} from 'crypto';
import forge from 'node-forge';
import {AuditService} from '../../common/audit.service';
import {SecretCipher} from '../../common/crypto/secret-cipher';
import {PrismaService} from '../../common/prisma.service';
import {SECRET_PROVIDER, SecretProvider} from '../../common/secrets/secret-provider';
import {EntitlementsService} from '../../entitlements/entitlements.service';
import {filterInventory, inventoryQueries} from '../domain/capabilities';
import {enrollmentAllowedFor} from '../domain/command-catalog';
import {CommandLifecycleService} from '../commands/command-lifecycle.service';
import {buildEnrollmentProfile, CONSENT_VERSION, consentText, signProfile} from './enrollment-profile';
import {issueDeviceIdentity, loadIdentityCa} from './identity-issuer';
import {peekSignerFingerprint, SignatureError, verifyMdmSignature} from './mdm-signature';
import {buildPlist, parsePlist, PlistError, str} from './plist';

const SESSION_TTL_MS = 30 * 60_000;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export type EnrollmentRequest = {
  ownership: 'PERSONAL' | 'COMPANY';
  enrollmentType: 'APPLE_USER_ENROLLMENT' | 'APPLE_DEVICE_ENROLLMENT' | 'APPLE_ADE';
  platform: 'IOS' | 'IPADOS';
  consentVersion?: string;
  managedAppleId?: string;
};

type Authenticated = {device: ManagedDevice; server: AppleMdmServer; message: Record<string, unknown>};

@Injectable()
export class AppleMdmService {
  private readonly logger = new Logger(AppleMdmService.name);
  private readonly caCache = new Map<string, {cas: forge.pki.Certificate[]; expires: number}>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cipher: SecretCipher,
    private readonly entitlements: EntitlementsService,
    private readonly lifecycle: CommandLifecycleService,
    @Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider,
  ) {}

  // --------------------------------------------------------------------------- enrollment (authenticated user)

  async createEnrollment(actor: {userId: string; tenantId: string}, request: EnrollmentRequest) {
    const refusal = enrollmentAllowedFor(request.ownership, request.enrollmentType, request.platform);
    if (refusal) throw new BadRequestException(refusal);
    await this.entitlements.assertFeature(actor.userId, request.ownership === 'PERSONAL' ? 'device.enrollment.personal' : 'device.enrollment.company');
    // BYOD transparency: the person must have accepted the current disclosure before a personal session exists.
    if (request.ownership === 'PERSONAL' && request.consentVersion !== CONSENT_VERSION) {
      throw new BadRequestException({code: 'CONSENT_REQUIRED', message: 'Accept the current management disclosure to continue', consentVersion: CONSENT_VERSION, consentText: consentText('PERSONAL')});
    }
    if (request.enrollmentType === 'APPLE_USER_ENROLLMENT' && !request.managedAppleId) throw new BadRequestException('User Enrollment needs a Managed Apple ID');

    const count = await this.prisma.asTenant(actor.tenantId, tx => tx.managedDevice.count({where: {userId: actor.userId, status: {notIn: ['RETIRED']}}}));
    await this.entitlements.assertDeviceCapacity(actor.userId, count);
    await this.ensureServer(actor.tenantId);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.prisma.asTenant(actor.tenantId, async tx => {
      await tx.mdmEnrollmentSession.create({
        data: {
          tenantId: actor.tenantId, userId: actor.userId, platform: request.platform, ownership: request.ownership, enrollmentType: request.enrollmentType, tokenHash: sha256(token),
          consentVersion: request.ownership === 'PERSONAL' ? CONSENT_VERSION : null, consentedAt: request.ownership === 'PERSONAL' ? new Date() : null, expiresAt,
        },
      });
      await this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'enrollment.apple.created', outcome: 'ACCEPTED', metadata: {ownership: request.ownership, enrollmentType: request.enrollmentType, managedAppleId: request.managedAppleId ? 'provided' : undefined}});
    });
    const base = process.env.PUBLIC_MDM_BASE_URL ?? '';
    return {profileUrl: `${base}/api/mdm/apple/enroll/${token}`, expiresAt, ownership: request.ownership, disclosure: consentText(request.ownership)};
  }

  /** One-time profile download. The token is consumed here, so a leaked link cannot enroll a second device. */
  async issueProfile(token: string, managedAppleId?: string): Promise<string | Buffer> {
    const session = await this.prisma.asSystem(tx => tx.mdmEnrollmentSession.findUnique({where: {tokenHash: sha256(token)}}));
    if (!session || session.consumedAt || session.expiresAt <= new Date()) throw new UnauthorizedException('This enrollment link is not valid');
    if (session.ownership === 'PERSONAL' && !session.consentedAt) throw new ForbiddenException('Consent has not been recorded');
    const server = await this.ensureServer(session.tenantId);
    const ca = loadIdentityCa(await this.secrets.resolve(this.required(server.identityCaRef, 'identity CA')));
    const identity = issueDeviceIdentity(ca, `isavecloud-${session.id}`);

    const claimed = await this.prisma.asTenant(session.tenantId, async tx => {
      const consumed = await tx.mdmEnrollmentSession.updateMany({where: {id: session.id, consumedAt: null}, data: {consumedAt: new Date()}});
      if (consumed.count !== 1) return false;
      const device = await tx.managedDevice.create({
        data: {
          tenantId: session.tenantId, userId: session.userId, platform: session.platform, ownership: session.ownership, enrollmentType: session.enrollmentType, enrollmentState: 'PROVISIONING_PENDING',
          status: 'ENROLLING', externalId: `pending:${session.id}`, identityFingerprint: identity.fingerprint, appleServerId: server.id, topic: server.topic,
        },
      });
      await tx.mdmEnrollmentSession.update({where: {id: session.id}, data: {deviceId: device.id}});
      await this.audit.record(tx, {tenantId: session.tenantId, deviceId: device.id, actorId: session.userId, action: 'enrollment.apple.profile_issued', outcome: 'SUCCEEDED'});
      return true;
    });
    if (!claimed) throw new UnauthorizedException('This enrollment link has already been used');

    const base = process.env.PUBLIC_MDM_BASE_URL ?? '';
    const xml = buildEnrollmentProfile({
      serverUrl: `${base}/api/mdm/apple/connect`, checkInUrl: `${base}/api/mdm/apple/checkin`, topic: this.required(server.topic, 'APNs topic'), identity,
      ownership: session.ownership, userEnrollment: session.enrollmentType === 'APPLE_USER_ENROLLMENT', managedAppleId,
    });
    // Optional signing: a TLS-trusted certificate makes iOS show the organisation as verified. Unsigned profiles still enroll.
    const certRef = process.env.APPLE_PROFILE_SIGNING_CERT_SECRET_REF;
    const keyRef = process.env.APPLE_PROFILE_SIGNING_KEY_SECRET_REF;
    if (!certRef || !keyRef) return xml;
    const certificates = (await this.secrets.resolve(certRef)).toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    const [leaf, ...chain] = certificates;
    if (!leaf) throw new ServiceUnavailableException('The profile signing certificate is not readable');
    return signProfile(xml, {certificatePem: leaf, chainPem: chain, privateKeyPem: (await this.secrets.resolve(keyRef)).toString('utf8')});
  }

  // --------------------------------------------------------------------------- device protocol

  async checkin(body: Buffer, signature: string | undefined): Promise<void> {
    const message = this.parse(body);
    const type = str(message['MessageType'], 32);
    if (!type) throw new BadRequestException('Missing MessageType');
    const {device, server} = await this.authenticateDevice(body, signature, message);
    const identifier = str(message['UDID']) ?? str(message['EnrollmentID']);
    if (!identifier) throw new BadRequestException('Missing device identifier');

    if (type === 'Authenticate') return this.onAuthenticate(device, identifier, message);
    this.assertBound(device, identifier);
    if (type === 'TokenUpdate') return this.onTokenUpdate(device, server, message);
    if (type === 'CheckOut') return this.onCheckOut(device);
    // Other check-in message types (UserAuthenticate, DeclarativeManagement, GetBootstrapToken...) are not implemented; Apple accepts a 200 for them.
    this.logger.debug(`Ignoring check-in message type ${type.slice(0, 32)}`);
  }

  /** Apple's command loop: a request reports the previous result (or Idle) and the response carries the next command, or nothing. */
  async connect(body: Buffer, signature: string | undefined): Promise<string | null> {
    const message = this.parse(body);
    const {device} = await this.authenticateDevice(body, signature, message);
    this.assertBound(device, str(message['UDID']) ?? str(message['EnrollmentID']) ?? '');
    if (device.status === 'RETIRED' || device.status === 'BLOCKED') throw new ForbiddenException('Device is not active');

    const status = str(message['Status'], 32);
    const commandUuid = str(message['CommandUUID'], 64);
    await this.prisma.asTenant(device.tenantId, tx => tx.managedDevice.update({where: {id: device.id}, data: {lastCheckinAt: new Date()}}));

    if (commandUuid && status) {
      if (status === 'Acknowledged') {
        const applied = await this.lifecycle.applyResult(device.tenantId, device.id, commandUuid, {kind: 'acknowledged', response: this.safeResponse(message)});
        if (applied) await this.afterAcknowledged(device, commandUuid, message);
      } else if (status === 'NotNow') {
        await this.lifecycle.applyResult(device.tenantId, device.id, commandUuid, {kind: 'not_now'});
      } else if (status === 'Error' || status === 'CommandFormatError') {
        const chain = Array.isArray(message['ErrorChain']) ? (message['ErrorChain'] as Record<string, unknown>[]) : [];
        const code = String(chain[0]?.['ErrorCode'] ?? status);
        await this.lifecycle.applyResult(device.tenantId, device.id, commandUuid, {kind: 'error', errorCode: code, errorMessage: str(chain[0]?.['LocalizedDescription'], 300), response: this.safeResponse(message)});
      }
    }
    const next = await this.lifecycle.claimNext(device.tenantId, device.id);
    return next ? this.toWire(next, device) : null;
  }

  // --------------------------------------------------------------------------- internals

  private parse(body: Buffer): Record<string, unknown> {
    try {
      return parsePlist(body);
    } catch (error) {
      if (error instanceof PlistError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  /**
   * Device authentication: the Mdm-Signature certificate identifies a device we issued an identity to (pinned fingerprint), chains to that
   * server's identity CA, and the signature verifies over the exact request body. Anything else is an unauthenticated caller.
   */
  private async authenticateDevice(body: Buffer, signature: string | undefined, message: Record<string, unknown>): Promise<Authenticated> {
    let fingerprint: string;
    try {
      fingerprint = peekSignerFingerprint(signature);
    } catch (error) {
      throw new UnauthorizedException(error instanceof SignatureError ? error.message : 'Invalid signature');
    }
    const device = await this.prisma.asSystem(tx => tx.managedDevice.findFirst({where: {identityFingerprint: fingerprint, platform: {in: ['IOS', 'IPADOS']}}, include: {appleServer: true}}));
    if (!device || !device.appleServer) throw new UnauthorizedException('Unknown device identity');
    const server = device.appleServer;
    try {
      verifyMdmSignature(body, signature, await this.caFor(server));
    } catch (error) {
      await this.prisma.asTenant(device.tenantId, tx => this.audit.record(tx, {tenantId: device.tenantId, deviceId: device.id, actorId: 'device', action: 'apple.signature', outcome: 'DENIED', reason: error instanceof SignatureError ? error.message : 'error'}));
      throw new UnauthorizedException('Signature verification failed');
    }
    // Topic binding: a message addressed to a different MDM topic is not for this server.
    const topic = str(message['Topic']);
    if (topic && server.topic && topic !== server.topic) throw new UnauthorizedException('Topic mismatch');
    const {appleServer: _ignored, ...plain} = device as ManagedDevice & {appleServer: AppleMdmServer | null};
    return {device: plain as ManagedDevice, server, message};
  }

  private assertBound(device: ManagedDevice, identifier: string) {
    if (!identifier || device.externalId !== identifier) throw new UnauthorizedException('Device identifier does not match the enrolled device');
  }

  private async onAuthenticate(device: ManagedDevice, identifier: string, message: Record<string, unknown>) {
    if (device.status !== 'ENROLLING' || !device.externalId.startsWith('pending:')) throw new ForbiddenException('This identity is already bound to a device');
    const serial = device.ownership === 'COMPANY' ? str(message['SerialNumber'], 64) : undefined; // BYOD never records a serial number
    try {
      await this.prisma.asTenant(device.tenantId, async tx => {
        await tx.managedDevice.update({
          where: {id: device.id},
          data: {externalId: identifier, serialNumber: serial, model: str(message['ProductName'], 64), osVersion: str(message['OSVersion'], 32), lastCheckinAt: new Date()},
        });
        await this.audit.record(tx, {tenantId: device.tenantId, deviceId: device.id, actorId: 'device', action: 'apple.authenticate', outcome: 'SUCCEEDED'});
      });
    } catch {
      throw new ForbiddenException('That device is already enrolled');
    }
  }

  private async onTokenUpdate(device: ManagedDevice, server: AppleMdmServer, message: Record<string, unknown>) {
    const token = message['Token'];
    const pushMagic = str(message['PushMagic'], 128);
    const topic = str(message['Topic']);
    if (!Buffer.isBuffer(token) || !pushMagic || !topic) throw new BadRequestException('Incomplete token update');
    if (server.topic && topic !== server.topic) throw new UnauthorizedException('Topic mismatch');
    const unlock = message['UnlockToken'];
    const enc = {
      pushTokenEnc: await this.cipher.encrypt(token.toString('hex')),
      pushMagicEnc: await this.cipher.encrypt(pushMagic),
      unlockTokenEnc: Buffer.isBuffer(unlock) && device.ownership === 'COMPANY' ? await this.cipher.encrypt(unlock.toString('base64')) : null, // BYOD: no unlock token is kept
    };
    const first = device.status === 'ENROLLING';
    await this.prisma.asTenant(device.tenantId, async tx => {
      await tx.managedDevice.update({where: {id: device.id}, data: {...enc, topic, status: 'ACTIVE', enrollmentState: 'OWNER_VERIFIED', lastCheckinAt: new Date()}});
      await this.audit.record(tx, {tenantId: device.tenantId, deviceId: device.id, actorId: 'device', action: 'apple.token_update', outcome: 'SUCCEEDED'});
      if (first) {
        // Read the device back before offering any action: capabilities come from what the device reports, not from what we hoped for.
        await tx.mdmCommand.create({
          data: {
            tenantId: device.tenantId, deviceId: device.id, commandUuid: randomUUID(), commandType: 'DeviceInformation', status: 'QUEUED', risk: 'LOW', requestedBy: 'system', nonce: randomBytes(12).toString('hex'),
            payload: {RequestType: 'DeviceInformation', Queries: inventoryQueries(device.ownership)}, expiresAt: new Date(Date.now() + 24 * 3600_000),
          },
        });
      }
    });
  }

  private async onCheckOut(device: ManagedDevice) {
    await this.prisma.asTenant(device.tenantId, async tx => {
      await tx.managedDevice.update({where: {id: device.id}, data: {status: 'RETIRED', enrollmentState: 'REVOKED', retiredAt: new Date(), pushTokenEnc: null, pushMagicEnc: null, unlockTokenEnc: null}});
      await tx.mdmCommand.updateMany({where: {deviceId: device.id, status: {in: ['QUEUED', 'AWAITING_APPROVAL']}}, data: {status: 'CANCELLED', completedAt: new Date(), errorCode: 'DEVICE_CHECKED_OUT'}});
      await this.audit.record(tx, {tenantId: device.tenantId, deviceId: device.id, actorId: 'device', action: 'apple.checkout', outcome: 'SUCCEEDED'});
    });
  }

  /** Reads back the device's own answer for the command it just acknowledged. */
  private async afterAcknowledged(device: ManagedDevice, commandUuid: string, message: Record<string, unknown>) {
    const command = await this.prisma.asTenant(device.tenantId, tx => tx.mdmCommand.findFirst({where: {commandUuid, deviceId: device.id}}));
    if (command?.commandType !== 'DeviceInformation') return;
    const responses = message['QueryResponses'];
    if (!responses || typeof responses !== 'object') return;
    const info = filterInventory(device.ownership, responses as Record<string, unknown>);
    const supervised = device.ownership === 'COMPANY' && info['IsSupervised'] === true;
    // Verification: a company device is only "verified" when the device itself reports supervision; otherwise it is degraded and full-control commands stay refused.
    const verified = device.ownership === 'PERSONAL' || supervised;
    await this.prisma.asTenant(device.tenantId, async tx => {
      await tx.managedDevice.update({
        where: {id: device.id},
        data: {
          model: str(info['ModelName'], 64) ?? str(info['Model'], 64), osVersion: str(info['OSVersion'], 32), isSupervised: supervised,
          serialNumber: device.ownership === 'COMPANY' ? str(info['SerialNumber'], 64) : undefined, capabilitiesAt: new Date(), lastInventoryAt: new Date(),
          enrollmentState: verified ? 'POLICY_VERIFIED' : 'DEGRADED', providerState: {inLostMode: info['IsMDMLostModeEnabled'] === true},
        },
      });
      await this.audit.record(tx, {tenantId: device.tenantId, deviceId: device.id, actorId: 'device', action: 'apple.inventory', outcome: 'SUCCEEDED', metadata: {fields: Object.keys(info), supervised}});
    });
  }

  /** The stored response keeps command bookkeeping but not the inventory payload of a personal device. */
  private safeResponse(message: Record<string, unknown>): Record<string, unknown> {
    const {QueryResponses: _q, UDID: _u, EnrollmentID: _e, ...rest} = message;
    return JSON.parse(JSON.stringify(rest, (_key, value) => (Buffer.isBuffer(value) ? undefined : value)));
  }

  /** Converts a stored command to the Apple wire plist. Only whitelisted fields are ever emitted. */
  toWire(command: MdmCommand, device: ManagedDevice): string {
    const p = (command.payload ?? {}) as Record<string, unknown>;
    const body: Record<string, unknown> = {RequestType: command.commandType};
    switch (command.commandType) {
      case 'DeviceInformation': body['Queries'] = inventoryQueries(device.ownership); break;
      case 'DeviceLock': body['Message'] = p['message']; body['PhoneNumber'] = p['phoneNumber']; break;
      case 'EnableLostMode': body['Message'] = p['message']; body['PhoneNumber'] = p['phoneNumber']; body['Footnote'] = p['footnote']; break;
      case 'RetireDevice': body['RequestType'] = 'RemoveProfile'; body['Identifier'] = 'com.isavecloud.mdm.enroll'; break;
      case 'EraseDevice': body['PreserveDataPlan'] = false; break;
      case 'RestartDevice': body['NotifyUser'] = false; break;
      default: break; // DisableLostMode, PlayLostModeSound carry no parameters
    }
    for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
    return buildPlist({CommandUUID: command.commandUuid, Command: body});
  }

  private required(value: string | null | undefined, what: string): string {
    if (!value) throw new ServiceUnavailableException(`Apple MDM is not provisioned: ${what} is missing`);
    return value;
  }

  /** Per-tenant Apple server. The platform's shared server (secret refs from the environment) is attached on first use. */
  private async ensureServer(tenantId: string): Promise<AppleMdmServer> {
    const existing = await this.prisma.asTenant(tenantId, tx => tx.appleMdmServer.findFirst({where: {tenantId, enabled: true}}));
    if (existing) return existing;
    const {APPLE_APNS_TOPIC: topic, APPLE_APNS_CERT_SECRET_REF: cert, APPLE_APNS_KEY_SECRET_REF: key, APPLE_IDENTITY_CA_SECRET_REF: ca} = process.env;
    if (!topic || !cert || !key || !ca || topic.includes('<')) {
      throw new ServiceUnavailableException({code: 'APPLE_MDM_NOT_PROVISIONED', message: 'Apple MDM is not set up for this deployment yet. An administrator must configure the APNs MDM push certificate and identity CA.'});
    }
    return this.prisma.asTenant(tenantId, tx => tx.appleMdmServer.create({data: {tenantId, name: 'iSaveCloud', topic, apnsCertificateRef: cert, apnsKeyRef: key, identityCaRef: ca}}));
  }

  private async caFor(server: AppleMdmServer): Promise<forge.pki.Certificate[]> {
    const hit = this.caCache.get(server.id);
    if (hit && hit.expires > Date.now()) return hit.cas;
    const ca = loadIdentityCa(await this.secrets.resolve(this.required(server.identityCaRef, 'identity CA')));
    this.caCache.set(server.id, {cas: [ca.certificate], expires: Date.now() + 5 * 60_000});
    return [ca.certificate];
  }
}

export function httpStatusOf(error: unknown): number {
  return error instanceof HttpException ? error.getStatus() : 500;
}

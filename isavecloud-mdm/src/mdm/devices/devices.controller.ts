import {Controller, Get, NotFoundException, Param, Query} from '@nestjs/common';
import {PrismaService} from '../../common/prisma.service';
import {uuidOf} from '../../common/validation';
import {EntitlementsService, PLAN_FEATURES} from '../../entitlements/entitlements.service';
import {CurrentActor} from '../../platform/platform-auth';
import type {Actor} from '../../platform/platform-auth';
import {evaluateAll} from '../domain/capabilities';
import {factsOf} from '../commands/commands.service';
import {CONSENT_VERSION, consentText} from '../apple/enrollment-profile';

// Explicit allow-list of columns returned to a browser. Push tokens, PushMagic, unlock tokens, identity fingerprints and raw provider state never leave the service.
const DEVICE_SELECT = {
  id: true, platform: true, ownership: true, enrollmentType: true, enrollmentState: true, status: true, model: true, osVersion: true, manufacturer: true, isSupervised: true,
  lastCheckinAt: true, lastInventoryAt: true, capabilitiesAt: true, lostModeAt: true, createdAt: true, legacyDeviceId: true, providerState: true,
} as const;

// providerState is used to compute capabilities (management mode, lost-mode flag) and is not itself returned.
const view = (device: Parameters<typeof factsOf>[0] & {providerState?: unknown}) => {
  const {providerState: _omit, ...rest} = device;
  return {...rest, capabilities: evaluateAll(factsOf(device))};
};

@Controller('mdm')
export class DevicesController {
  constructor(private readonly prisma: PrismaService, private readonly entitlements: EntitlementsService) {}

  @Get('devices')
  async list(@CurrentActor() actor: Actor, @Query('legacyDeviceId') legacyDeviceId?: string) {
    const linkedId = legacyDeviceId ? uuidOf(legacyDeviceId, 'legacyDeviceId') : undefined;
    const devices = await this.prisma.asTenant(actor.tenantId, tx => tx.managedDevice.findMany({where: {userId: actor.userId, ...(linkedId ? {legacyDeviceId:linkedId} : {})}, select: DEVICE_SELECT, orderBy: {createdAt: 'desc'}, take: 200}));
    return {devices: devices.map(device => view(device as never))};
  }

  @Get('devices/:id')
  async get(@CurrentActor() actor: Actor, @Param('id') idRaw: string) {
    const id = uuidOf(idRaw, 'id');
    const result = await this.prisma.asTenant(actor.tenantId, async tx => {
      const device = await tx.managedDevice.findFirst({where: {id, userId: actor.userId}, select: DEVICE_SELECT});
      if (!device) return null;
      const commands = await tx.mdmCommand.findMany({
        where: {deviceId: id}, orderBy: {queuedAt: 'desc'}, take: 30,
        select: {id: true, commandType: true, status: true, risk: true, approvalRequired: true, queuedAt: true, sentAt: true, completedAt: true, expiresAt: true, errorCode: true, requestedBy: true, recoveryCaseId: true},
      });
      const audit = await tx.mdmAuditEvent.findMany({where: {deviceId: id}, orderBy: {createdAt: 'desc'}, take: 30, select: {id: true, action: true, outcome: true, reason: true, actorId: true, createdAt: true}});
      return {device, commands, audit};
    });
    if (!result) throw new NotFoundException('Device not found');
    return {...view(result.device as never), commands: result.commands, audit: result.audit};
  }

  @Get('commands')
  async commands(@CurrentActor() actor: Actor, @Query('deviceId') deviceIdRaw?: string) {
    const deviceId = deviceIdRaw ? uuidOf(deviceIdRaw, 'deviceId') : undefined;
    const rows = await this.prisma.asTenant(actor.tenantId, tx =>
      tx.mdmCommand.findMany({
        where: {requestedBy: actor.userId, ...(deviceId ? {deviceId} : {})}, orderBy: {queuedAt: 'desc'}, take: 100,
        select: {id: true, deviceId: true, commandType: true, status: true, risk: true, approvalRequired: true, queuedAt: true, completedAt: true, expiresAt: true, errorCode: true},
      }),
    );
    return {commands: rows};
  }

  /** Tenant command center read model. Device ownership remains private to the tenant; provider secrets and raw responses are excluded. */
  @Get('command-center')
  async commandCenter(@CurrentActor() actor: Actor) {
    return this.prisma.asTenant(actor.tenantId, async tx => {
      const member = await tx.mdmTenantMember.findFirst({where: {tenantId: actor.tenantId, userId: actor.userId}});
      if (!member) throw new NotFoundException('Tenant command center not found');
      const [devices, commands] = await Promise.all([
        tx.managedDevice.findMany({where: {tenantId: actor.tenantId}, orderBy: {createdAt: 'desc'}, take: 200,
          select: {id:true,userId:true,platform:true,ownership:true,enrollmentType:true,enrollmentState:true,status:true,model:true,osVersion:true,isSupervised:true,lastCheckinAt:true,legacyDeviceId:true}}),
        tx.mdmCommand.findMany({where: {tenantId: actor.tenantId}, orderBy: {queuedAt: 'desc'}, take: 200,
          select: {id:true,deviceId:true,commandType:true,status:true,risk:true,approvalRequired:true,queuedAt:true,sentAt:true,completedAt:true,expiresAt:true,errorCode:true,requestedBy:true,correlationId:true}}),
      ]);
      return {tenantId:actor.tenantId, devices, commands};
    });
  }

  /** Cross-tenant read-only command oversight for platform admins and security-authorized staff. Never exposes command payloads/provider secrets. */
  @Get('admin/command-center')
  async adminCommandCenter(@CurrentActor() actor: Actor) {
    const role = actor.role.toUpperCase();
    if (!['ADMIN','SUPER_ADMIN'].includes(role)) {
      if (role !== 'STAFF') throw new NotFoundException('Command center not found');
      const permissions = await this.prisma.$queryRaw<{permissions: string[] | null}[]>`SELECT to_jsonb(u)->'operations_permissions' AS permissions FROM users u WHERE id = ${actor.userId}`;
      if (!permissions[0]?.permissions?.includes('security')) throw new NotFoundException('Command center not found');
    }
    return this.prisma.asSystem(async tx => {
      const [devices, commands] = await Promise.all([
        tx.managedDevice.groupBy({by:['platform','enrollmentState','isSupervised'], _count:{_all:true}}),
        tx.mdmCommand.findMany({orderBy:{queuedAt:'desc'},take:100,select:{id:true,tenantId:true,deviceId:true,commandType:true,status:true,risk:true,approvalRequired:true,queuedAt:true,completedAt:true,errorCode:true,correlationId:true,device:{select:{platform:true,model:true,osVersion:true}}}}),
      ]);
      return {available:true, summary:devices, commands};
    });
  }

  /** What the person's plan allows, so the dashboard can show upgrade prompts instead of dead buttons. */
  @Get('entitlements')
  async plan(@CurrentActor() actor: Actor) {
    const ent = await this.entitlements.load(actor.userId);
    return {planId: ent.planId, status: ent.status, lapsed: ent.lapsed, maxDevices: ent.maxDevices, features: ent.lapsed ? ['device.inventory.read', 'device.support.export', 'device.recovery.read'] : PLAN_FEATURES[ent.planId]};
  }

  @Get('consent')
  consent(@Query('kind') kind?: string) {
    const k = kind === 'COMPANY' ? 'COMPANY' : 'PERSONAL';
    return {version: CONSENT_VERSION, kind: k, text: consentText(k)};
  }
}

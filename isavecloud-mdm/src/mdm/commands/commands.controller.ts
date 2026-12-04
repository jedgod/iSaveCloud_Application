import {Body, Controller, Get, Headers, Param, Post} from '@nestjs/common';
import type {MdmCommand} from '../../generated/client';
import {PrismaService} from '../../common/prisma.service';
import {CurrentActor} from '../../platform/platform-auth';
import type {Actor} from '../../platform/platform-auth';
import {CreateCommandInput, MdmCommandsService} from './commands.service';

const publicCommand = (c: MdmCommand) => ({id: c.id, deviceId: c.deviceId, commandType: c.commandType, status: c.status, risk: c.risk, approvalRequired: c.approvalRequired, queuedAt: c.queuedAt, expiresAt: c.expiresAt, errorCode: c.errorCode});

@Controller('mdm/commands')
export class CommandsController {
  constructor(private readonly commands: MdmCommandsService, private readonly prisma: PrismaService) {}

  /** The tenant, user and step-up state come from the verified session. Nothing identifying is read from the request body or headers. */
  @Post()
  async create(@CurrentActor() actor: Actor, @Body() body: Omit<CreateCommandInput, 'idempotencyKey'>, @Headers('idempotency-key') idempotencyKey?: string, @Headers('x-current-device-id') currentDeviceId?: string) {
    return publicCommand(await this.commands.create(actor, {...body, idempotencyKey: idempotencyKey?.slice(0, 80), currentDeviceId: currentDeviceId?.slice(0, 80) || body?.currentDeviceId}));
  }

  @Get('pending-approval')
  async pending(@CurrentActor() actor: Actor) {
    const rows = await this.prisma.asTenant(actor.tenantId, async tx => {
      const member = await tx.mdmTenantMember.findFirst({where: {tenantId: actor.tenantId, userId: actor.userId}});
      if (!member) return [];
      return tx.mdmCommand.findMany({where: {status: 'AWAITING_APPROVAL', requestedBy: {not: actor.userId}}, orderBy: {queuedAt: 'asc'}, take: 50});
    });
    return {commands: rows.map(publicCommand)};
  }

  @Post(':id/approval')
  async approval(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: {approved: boolean; reason?: string}) {
    return publicCommand(await this.commands.decide(actor, id, body?.approved === true, body?.reason?.slice(0, 300)));
  }

  @Post(':id/cancel')
  async cancel(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return publicCommand(await this.commands.cancel(actor, id));
  }
}

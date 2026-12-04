import {BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post} from '@nestjs/common';
import {AuditService} from '../../common/audit.service';
import {PrismaService} from '../../common/prisma.service';
import {uuidOf} from '../../common/validation';
import {CurrentActor, RequireStepUp} from '../../platform/platform-auth';
import type {Actor} from '../../platform/platform-auth';

/** Only the tenant owner manages approvers. Approvers exist so critical commands always have a second, different, authenticated person. */
@Controller('mdm/members')
export class MembersController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentActor() actor: Actor) {
    const rows = await this.prisma.asTenant(actor.tenantId, tx => tx.mdmTenantMember.findMany({where: {tenantId: actor.tenantId}, orderBy: {createdAt: 'asc'}}));
    return {members: rows.map(({id, userId, role, createdAt}) => ({id, userId, role, createdAt}))};
  }

  @Post()
  @RequireStepUp()
  async add(@CurrentActor() actor: Actor, @Body() body: {email: string}) {
    const email = String(body?.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new BadRequestException('Enter a valid email');
    const users = await this.prisma.$queryRaw<{id: string}[]>`SELECT id FROM users WHERE lower(email) = ${email} AND account_deleted_at IS NULL LIMIT 1`;
    if (!users[0]) throw new NotFoundException('No iSaveCloud account uses that email');
    return this.prisma.asTenant(actor.tenantId, async tx => {
      const me = await tx.mdmTenantMember.findFirst({where: {tenantId: actor.tenantId, userId: actor.userId}});
      if (me?.role !== 'OWNER') throw new ForbiddenException('Only the account owner can add approvers');
      const member = await tx.mdmTenantMember.upsert({where: {tenantId_userId: {tenantId: actor.tenantId, userId: users[0].id}}, create: {tenantId: actor.tenantId, userId: users[0].id, role: 'APPROVER', addedBy: actor.userId}, update: {}});
      await this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'member.added', outcome: 'SUCCEEDED', metadata: {userId: member.userId}});
      return {id: member.id, userId: member.userId, role: member.role};
    });
  }

  @Delete(':id')
  @RequireStepUp()
  async remove(@CurrentActor() actor: Actor, @Param('id') idRaw: string) {
    const id = uuidOf(idRaw, 'id');
    return this.prisma.asTenant(actor.tenantId, async tx => {
      const me = await tx.mdmTenantMember.findFirst({where: {tenantId: actor.tenantId, userId: actor.userId}});
      if (me?.role !== 'OWNER') throw new ForbiddenException('Only the account owner can remove approvers');
      const target = await tx.mdmTenantMember.findFirst({where: {id, tenantId: actor.tenantId}});
      if (!target) throw new NotFoundException('Member not found');
      if (target.role === 'OWNER') throw new ForbiddenException('The owner cannot be removed');
      await tx.mdmTenantMember.delete({where: {id}});
      await this.audit.record(tx, {tenantId: actor.tenantId, actorId: actor.userId, action: 'member.removed', outcome: 'SUCCEEDED', metadata: {userId: target.userId}});
      return {removed: true};
    });
  }
}

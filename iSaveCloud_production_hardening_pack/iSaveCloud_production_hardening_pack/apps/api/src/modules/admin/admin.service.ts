import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}
  listUsers() { return this.prisma.user.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }); }
  async disableUser(actor: any, userId: string) {
    const user = await this.prisma.user.update({ where: { id: userId }, data: { status: 'DISABLED' } as any });
    await this.audit.record({ actorId: actor?.id, actorEmail: actor?.email, action: 'ADMIN_USER_DISABLED', entityType: 'User', entityId: userId });
    return user;
  }
  auditLogs() { return this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }); }
  async storageOverview() {
    const files = await this.prisma.file.aggregate({ _sum: { sizeBytes: true as any }, _count: true as any } as any);
    return files;
  }
}

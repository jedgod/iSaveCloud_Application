import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class AuditLogsService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }); }
}

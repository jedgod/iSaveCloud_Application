import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class RecoveryReportsService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.recoveryReport.findMany({ orderBy: { createdAt: "desc" }, take: 50 }); }
}

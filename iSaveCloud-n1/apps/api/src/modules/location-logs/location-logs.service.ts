import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class LocationLogsService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.locationLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 }); }
}

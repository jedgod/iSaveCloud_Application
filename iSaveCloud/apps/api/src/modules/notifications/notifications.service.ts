import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.notification.findMany({ orderBy: { createdAt: "desc" }, take: 50 }); }
}

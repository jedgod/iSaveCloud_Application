import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class SubscriptionsService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.subscription.findMany({ include: { user: { select: { email: true, fullName: true } } } }); }
}

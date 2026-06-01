import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class VaultService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.vaultItem.findMany({ orderBy: { createdAt: "desc" }, take: 50 }); }
}

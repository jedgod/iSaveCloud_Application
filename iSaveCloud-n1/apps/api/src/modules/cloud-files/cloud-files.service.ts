import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class CloudFilesService {
  constructor(private prisma: PrismaService) {}
  list() { return this.prisma.cloudFile.findMany({ orderBy: { createdAt: "desc" }, take: 50 }); }
}

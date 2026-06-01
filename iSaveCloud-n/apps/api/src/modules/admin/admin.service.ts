import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}
  async dashboard() {
    const [users, devices, theftCases, files] = await Promise.all([
      this.prisma.user.count(), this.prisma.device.count(), this.prisma.theftCase.count(), this.prisma.cloudFile.count()
    ]);
    return { users, devices, theftCases, files };
  }
}

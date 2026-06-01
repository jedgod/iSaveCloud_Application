import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BackupsController } from './backups.controller';
import { BackupsService } from './backups.service';

@Module({
  controllers: [BackupsController],
  providers: [PrismaService, BackupsService],
  exports: [BackupsService],
})
export class BackupsModule {}
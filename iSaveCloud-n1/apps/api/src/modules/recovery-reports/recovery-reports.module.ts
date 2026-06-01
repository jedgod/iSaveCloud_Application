import { Module } from '@nestjs/common';
import { RecoveryReportsController } from './recovery-reports.controller';
import { RecoveryReportsService } from './recovery-reports.service';
@Module({ controllers: [RecoveryReportsController], providers: [RecoveryReportsService] })
export class RecoveryReportsModule {}

import { Module } from '@nestjs/common';
import { RecoveryController } from './recovery.controller';
import { RecoveryLiveController } from './recovery-live.controller';
import { RecoveryAgentController } from './recovery-agent.controller';
import { LostModeController } from './lost-mode.controller';
import { RecoveryService } from './recovery.service';
import { LostModeService } from './lost-mode.service';
import { RecoveryReportPdfService } from './recovery-report-pdf.service';
import { BackupSignedUrlService } from './backup-signed-url.service';
import { RestoreJobService } from './restore-job.service';
import { TrustedContactService } from './trusted-contact.service';
import { BackupService } from './backup.service';
import { EvidenceZipService } from './evidence-zip.service';
import { PrismaService } from '../prisma/prisma.service';
import { DevicesModule } from '../devices/devices.module';
import { TenantActionClient } from '../mdm/tenant-action-client';

@Module({
  imports: [DevicesModule],
  controllers: [RecoveryController, RecoveryLiveController, RecoveryAgentController, LostModeController],
  providers: [
    PrismaService,
    RecoveryService,
    LostModeService,
    RecoveryReportPdfService,
    BackupSignedUrlService,
    RestoreJobService,
    TrustedContactService,
    BackupService,
    EvidenceZipService,
    TenantActionClient,
  ],
  exports: [LostModeService],
})
export class RecoveryModule {}

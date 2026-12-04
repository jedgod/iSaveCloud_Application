import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  Headers,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';

import { RecoveryService } from './recovery.service';
import { RecoveryReportPdfService } from './recovery-report-pdf.service';
import { BackupSignedUrlService } from './backup-signed-url.service';
import { RestoreJobService } from './restore-job.service';
import { TrustedContactService } from './trusted-contact.service';
import { BackupService } from './backup.service';
import { EvidenceZipService } from './evidence-zip.service';

import { ReportMissingDto } from './dto/report-missing.dto';
import { StartRestoreDto } from './dto/start-restore.dto';

@UseGuards(JwtAuthGuard)
@Controller('recovery')
export class RecoveryController {
  constructor(
    private readonly recoveryService: RecoveryService,
    private readonly pdfService: RecoveryReportPdfService,
    private readonly signedUrlService: BackupSignedUrlService,
    private readonly restoreJobService: RestoreJobService,
    private readonly trustedContactService: TrustedContactService,
    private readonly backupService: BackupService,
    private readonly evidenceZipService: EvidenceZipService,
  ) {}

  @Get('cases')
  listCases(@CurrentUser() user: AuthUser) {
    return this.recoveryService.listCases(user.id);
  }

  @Post('report')
  reportMissing(@CurrentUser() user: AuthUser, @Body() dto: ReportMissingDto, @Headers('authorization') authorization: string, @Headers('x-current-device-id') currentDeviceId: string) {
    return this.recoveryService.reportMissingOrStolen(user.id, dto, authorization, currentDeviceId);
  }

  @Get('cases/:caseId')
  getCase(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getCase(user.id, caseId);
  }

  @Get('cases/:caseId/audit-dashboard')
  audit(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getAuditDashboard(user.id, caseId);
  }

  @Get('cases/:caseId/evidence')
  getEvidence(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getEvidence(user.id, caseId);
  }

  @Post('cases/:caseId/evidence')
  createEvidence(
    @CurrentUser() user: AuthUser,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.recoveryService.createEvidence(user.id, caseId, body);
  }

  @Get('cases/:caseId/locations')
  getLocations(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getLocations(user.id, caseId);
  }

  @Post('cases/:caseId/locations')
  createLocation(
    @CurrentUser() user: AuthUser,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.recoveryService.createLocation(user.id, caseId, body);
  }

  @Get('cases/:caseId/backups')
  getCaseBackups(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getBackups(user.id, caseId);
  }

  @Post('cases/:caseId/backups')
  createCaseBackup(
    @CurrentUser() user: AuthUser,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.recoveryService.createBackup(user.id, caseId, body);
  }

  @Get('cases/:caseId/audit')
  getAudit(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.recoveryService.getAudit(user.id, caseId);
  }

  @Get('devices/:deviceId/backups')
  listBackups(@CurrentUser() user: AuthUser, @Param('deviceId') deviceId: string) {
    return this.backupService.listBackups(user.id, deviceId);
  }

  @Post('backups/:backupId/signed-download-url')
  signedUrl(@CurrentUser() user: AuthUser, @Param('backupId') backupId: string) {
    return this.signedUrlService.createDownloadUrl(user.id, backupId);
  }

  @Post('restore/start')
  startRestore(@CurrentUser() user: AuthUser, @Body() dto: StartRestoreDto) {
    return this.restoreJobService.startRestore(user.id, dto);
  }

  @Get('restore/jobs')
  restoreJobs(@CurrentUser() user: AuthUser) {
    return this.restoreJobService.list(user.id);
  }

  @Get('trusted-contacts')
  listTrustedContacts(@CurrentUser() user: AuthUser) {
    return this.trustedContactService.list(user.id);
  }

  @Post('cases/:caseId/notify-trusted-contacts')
  notify(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.trustedContactService.notifyTrustedContacts(user.id, caseId);
  }

  @Get('cases/:caseId/police-report.pdf')
  async policeReport(
    @CurrentUser() user: AuthUser,
    @Param('caseId') caseId: string,
    @Res() res: Response,
  ) {
    const pdf = await this.pdfService.generatePdf(user.id, caseId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="isavecloud-police-report-${caseId}.pdf"`,
    );

    return res.send(pdf);
  }

  @Get('cases/:caseId/evidence.zip')
  async evidenceZip(
    @CurrentUser() user: AuthUser,
    @Param('caseId') caseId: string,
    @Res() res: Response,
  ) {
    const zip = await this.evidenceZipService.createZipStream(user.id, caseId);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="isavecloud-evidence-${caseId}.zip"`,
    );

    return zip.pipe(res);
  }
}

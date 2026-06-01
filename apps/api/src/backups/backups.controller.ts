import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { BackupsService } from './backups.service';
import { CreateBackupDto } from './dto/create-backup.dto';
import { BackupAgentStatusDto } from './dto/backup-agent-status.dto';
import { RestoreBackupDto } from './dto/restore-backup.dto';

@Controller()
export class BackupsController {
  constructor(private readonly backupsService: BackupsService) {}

  @UseGuards(JwtAuthGuard)
  @Get('backups')
  list(@CurrentUser() user: AuthUser, @Query('deviceId') deviceId?: string) {
    return this.backupsService.listBackups(user.id, deviceId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('backups/stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.backupsService.getStats(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('backups/jobs')
  jobs(@CurrentUser() user: AuthUser) {
    return this.backupsService.listJobs(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('backups/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') backupId: string) {
    return this.backupsService.getBackup(user.id, backupId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('backups')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBackupDto) {
    return this.backupsService.createBackup(user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('backups/restore')
  restore(@CurrentUser() user: AuthUser, @Body() dto: RestoreBackupDto) {
    return this.backupsService.restoreBackup(user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('backups/:id')
  delete(@CurrentUser() user: AuthUser, @Param('id') backupId: string) {
    return this.backupsService.deleteBackup(user.id, backupId);
  }

  @Post('device-agent/backup-status')
  agentStatus(@Body() dto: BackupAgentStatusDto) {
    return this.backupsService.updateAgentStatus(dto);
  }
}
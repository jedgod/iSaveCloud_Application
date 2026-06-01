import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../auth/current-user.decorator';
import { DeviceMoreService } from './device-more.service';
import {
  DeletePermanentlyDto,
  RenameDeviceMoreDto,
  SecureFreezeDto,
  TransferBackupDto,
  UpdateMoreSettingsDto,
  WipeDeviceDto,
} from './dto/more-actions.dto';

@Controller('devices')
@UseGuards(JwtAuthGuard)
export class DeviceMoreController {
  constructor(private readonly moreService: DeviceMoreService) {}

  @Get(':id/details')
  details(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.details(user.id, id);
  }

  @Patch(':id/rename')
  rename(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RenameDeviceMoreDto) {
    return this.moreService.rename(user.id, id, dto.name);
  }

  @Get(':id/diagnostics')
  diagnostics(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.diagnostics(user.id, id);
  }

  @Get(':id/security-status')
  securityStatus(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.securityStatus(user.id, id);
  }

  @Get(':id/activity-log')
  activityLog(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.activityLog(user.id, id);
  }

  @Patch(':id/settings')
  settings(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateMoreSettingsDto) {
    return this.moreService.updateSettings(user.id, id, dto);
  }

  @Post(':id/backup-now')
  backupNow(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.backupNow(user.id, id);
  }

  @Post(':id/transfer-backup')
  transferBackup(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: TransferBackupDto) {
    return this.moreService.transferBackup(user.id, id, dto);
  }

  @Post(':id/play-siren')
  playSiren(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.playSiren(user.id, id);
  }

  @Post(':id/secure-freeze')
  secureFreeze(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SecureFreezeDto) {
    return this.moreService.secureFreeze(user.id, id, dto);
  }

  @Post(':id/wipe')
  wipe(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: WipeDeviceDto) {
    return this.moreService.wipe(user.id, id, dto);
  }

  @Post(':id/ownership-proof')
  ownershipProof(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.ownershipProof(user.id, id);
  }

  @Get(':id/export-report')
  exportReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.exportReport(user.id, id);
  }

  @Delete(':id/remove')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.moreService.remove(user.id, id);
  }

  @Delete(':id/delete-permanently')
  deletePermanently(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DeletePermanentlyDto,
  ) {
    return this.moreService.deletePermanently(user.id, id);
  }
}

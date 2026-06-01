import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { DeviceMoreActionsService } from './device-more-actions.service';
import {
  BackupNowDto,
  PlaySirenDto,
  RenameDeviceDto,
  SecureFreezeDto,
  TransferBackupDto,
  UpdateDeviceSettingsDto,
  WipeDeviceDto,
} from './dto/more-actions.dto';

@UseGuards(JwtAuthGuard)
@Controller('devices/:id')
export class DeviceMoreActionsController {
  constructor(private readonly service: DeviceMoreActionsService) {}

  @Get('details')
  details(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.details(user.id, deviceId);
  }

  @Patch('rename')
  rename(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: RenameDeviceDto,
  ) {
    return this.service.rename(user.id, deviceId, dto);
  }

  @Get('diagnostics')
  diagnostics(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.diagnostics(user.id, deviceId);
  }

  @Get('security-status')
  security(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.securityStatus(user.id, deviceId);
  }

  @Get('activity-log')
  activity(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.activityLog(user.id, deviceId);
  }

  @Patch('settings')
  settings(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: UpdateDeviceSettingsDto,
  ) {
    return this.service.updateSettings(user.id, deviceId, dto);
  }

  @Post('backup-now')
  backup(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: BackupNowDto,
  ) {
    return this.service.backupNow(user.id, deviceId, dto);
  }

  @Post('transfer-backup')
  transfer(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: TransferBackupDto,
  ) {
    return this.service.transferBackup(user.id, deviceId, dto);
  }

  @Post('play-siren')
  siren(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: PlaySirenDto,
  ) {
    return this.service.playSiren(user.id, deviceId, dto);
  }

  @Post('secure-freeze')
  freeze(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: SecureFreezeDto,
  ) {
    return this.service.secureFreeze(user.id, deviceId, dto);
  }

  @Post('wipe')
  wipe(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: WipeDeviceDto,
  ) {
    return this.service.wipeDevice(user.id, deviceId, dto);
  }

  @Post('ownership-proof')
  proof(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.ownershipProof(user.id, deviceId);
  }

  @Get('export-report')
  async export(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Res() res: Response,
  ) {
    const report = await this.service.exportReport(user.id, deviceId);

    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="device-report-${deviceId}.json"`,
    );

    return res.send(JSON.stringify(report, null, 2));
  }

  @Delete('remove')
  remove(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.service.removeDevice(user.id, deviceId);
  }

  @Delete('delete-permanently')
  deletePermanently(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() body: { verificationCode: string },
  ) {
    return this.service.deletePermanently(
      user.id,
      deviceId,
      body.verificationCode,
    );
  }
}

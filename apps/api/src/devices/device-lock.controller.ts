import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { DeviceLockService } from './device-lock.service';
import { LockDeviceDto } from './dto/lock-device.dto';
import { LockStatusDto } from './dto/lock-status.dto';

@Controller()
export class DeviceLockController {
  constructor(private readonly lockService: DeviceLockService) {}

  @UseGuards(JwtAuthGuard)
  @Post('devices/:id/lock')
  lockNow(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: LockDeviceDto,
  ) {
    return this.lockService.lockNow(user.id, deviceId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('devices/:id/lock-policy')
  getPolicy(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.lockService.getLockPolicy(user.id, deviceId);
  }

  @Post('device-agent/lock-status')
  lockStatus(@Body() dto: LockStatusDto) {
    return this.lockService.updateLockStatus(dto);
  }
}

import { Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { DeviceLockService } from './device-lock.service';
import { LockDeviceDto } from './dto/lock-device.dto';

@Controller()
export class DeviceLockController {
  constructor(private readonly lockService: DeviceLockService) {}

  @UseGuards(JwtAuthGuard)
  @Post('devices/:id/lock')
  lockNow(
    @CurrentUser() user: AuthUser,
    @Param('id') deviceId: string,
    @Body() dto: LockDeviceDto,
    @Headers('authorization') authorization: string,
    @Headers('x-current-device-id') currentDeviceId: string,
  ) {
    return this.lockService.lockNow(user.id, deviceId, dto, authorization, currentDeviceId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('devices/:id/lock-policy')
  getPolicy(@CurrentUser() user: AuthUser, @Param('id') deviceId: string) {
    return this.lockService.getLockPolicy(user.id, deviceId);
  }
}

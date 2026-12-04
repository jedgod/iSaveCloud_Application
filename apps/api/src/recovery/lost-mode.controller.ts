import { Body, Controller, Get, GoneException, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { LostModeService } from './lost-mode.service';
import { ActivateLostModeDto } from './dto/activate-lost-mode.dto';
import { StopLostModeDto } from './dto/stop-lost-mode.dto';
import { LostModeAgentStatusDto } from './dto/lost-mode-agent-status.dto';

@Controller()
export class LostModeController {
  constructor(private readonly lostModeService: LostModeService) {}

  @UseGuards(JwtAuthGuard)
  @Post('recovery/cases/:id/lost-mode')
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id') recoveryCaseId: string,
    @Body() dto: ActivateLostModeDto,
    @Headers('authorization') authorization: string,
    @Headers('x-current-device-id') currentDeviceId: string,
  ) {
    return this.lostModeService.activate(user.id, recoveryCaseId, dto, authorization, currentDeviceId);
  }

  @UseGuards(JwtAuthGuard)
  @Post('recovery/cases/:id/lost-mode/stop')
  stop(
    @CurrentUser() user: AuthUser,
    @Param('id') recoveryCaseId: string,
    @Body() dto: StopLostModeDto,
    @Headers('authorization') authorization: string,
    @Headers('x-current-device-id') currentDeviceId: string,
  ) {
    return this.lostModeService.stop(user.id, recoveryCaseId, dto, authorization, currentDeviceId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('recovery/cases/:id/lost-mode')
  status(@CurrentUser() user: AuthUser, @Param('id') recoveryCaseId: string) {
    return this.lostModeService.getStatus(user.id, recoveryCaseId);
  }

  @Post('device-agent/lost-mode-status')
  agentStatus(@Body() _dto: LostModeAgentStatusDto) {
    throw new GoneException('Unsigned agent status updates are disabled; command outcomes come from Tenant MDM Command Center.');
  }
}

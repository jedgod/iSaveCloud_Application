import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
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
  ) {
    return this.lostModeService.activate(user.id, recoveryCaseId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('recovery/cases/:id/lost-mode/stop')
  stop(
    @CurrentUser() user: AuthUser,
    @Param('id') recoveryCaseId: string,
    @Body() dto: StopLostModeDto,
  ) {
    return this.lostModeService.stop(user.id, recoveryCaseId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('recovery/cases/:id/lost-mode')
  status(@CurrentUser() user: AuthUser, @Param('id') recoveryCaseId: string) {
    return this.lostModeService.getStatus(user.id, recoveryCaseId);
  }

  @Post('device-agent/lost-mode-status')
  agentStatus(@Body() dto: LostModeAgentStatusDto) {
    return this.lostModeService.updateAgentStatus(dto);
  }
}

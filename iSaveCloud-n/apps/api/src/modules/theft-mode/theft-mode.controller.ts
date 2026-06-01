import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AddEvidenceDto, OpenTheftCaseDto } from './dto';
import { TheftModeService } from './theft-mode.service';
@Controller('theft-mode')
@UseGuards(JwtAuthGuard)
export class TheftModeController {
  constructor(private service: TheftModeService) {}
  @Get('cases') list(@CurrentUser() user: any) { return this.service.list(user.sub); }
  @Post('cases') open(@CurrentUser() user: any, @Body() dto: OpenTheftCaseDto) { return this.service.open(user.sub, dto); }
  @Post('cases/:id/evidence') evidence(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: AddEvidenceDto) { return this.service.addEvidence(user.sub, id, dto); }
}

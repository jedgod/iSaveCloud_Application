import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SecureRevealService } from './secure-reveal.service';
import { CreateRevealSessionDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('secure-reveal')
export class SecureRevealController {
  constructor(private service: SecureRevealService) {}

  @Post('sessions')
  createSession(@Req() req: any, @Body() dto: CreateRevealSessionDto) {
    return this.service.createSession(req.user.sub, dto);
  }

  @Get('devices/:deviceId/identifiers')
  reveal(@Req() req: any, @Param('deviceId') deviceId: string, @Query('sessionId') sessionId: string) {
    return this.service.revealDeviceIdentifiers(req.user.sub, sessionId, deviceId);
  }
}

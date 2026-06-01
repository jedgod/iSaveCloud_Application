import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DevicesService } from './devices.service';
import { CreateDeviceDto } from './dto';
@Controller('devices')
@UseGuards(JwtAuthGuard)
export class DevicesController {
  constructor(private service: DevicesService) {}
  @Get() list(@CurrentUser() user: any) { return this.service.list(user.sub); }
  @Post() create(@CurrentUser() user: any, @Body() dto: CreateDeviceDto) { return this.service.create(user.sub, dto); }
  @Post('identifiers/:id/reveal') reveal(@CurrentUser() user: any, @Param('id') id: string) { return this.service.revealIdentifier(user.sub, id); }
}

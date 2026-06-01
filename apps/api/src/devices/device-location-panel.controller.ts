import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../auth/current-user.decorator';
import { DeviceLocationPanelService } from './device-location-panel.service';
import { UpsertDeviceLocationDto } from './dto/upsert-device-location.dto';

@Controller('devices')
export class DeviceLocationPanelController {
  constructor(private readonly service: DeviceLocationPanelService) {}

  @UseGuards(JwtAuthGuard)
  @Get('last-known-locations')
  getLocations(@CurrentUser() user: AuthUser) {
    return this.service.getLastKnownLocations(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('locations')
  addLocation(@CurrentUser() user: AuthUser, @Body() dto: UpsertDeviceLocationDto) {
    return this.service.addLocation(user.id, dto);
  }
}

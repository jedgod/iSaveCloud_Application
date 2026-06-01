import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { RegisterDeviceDto } from './dto/register-device.dto';
import { DevicesService } from './devices.service';
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}
  @Post('register') register(@Body() dto: RegisterDeviceDto) { return this.devices.register(dto); }
  @Get() list() { return this.devices.list(); }
  @Get(':deviceId') get(@Param('deviceId') deviceId: string) { return this.devices.findByDeviceId(deviceId); }
}

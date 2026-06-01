import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  live() {
    return { status: 'ok', service: 'isavecloud-api', uptime: process.uptime() };
  }

  @Get('ready')
  ready() {
    return { status: 'ready', checks: { api: true } };
  }
}

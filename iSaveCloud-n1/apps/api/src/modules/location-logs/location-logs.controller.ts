import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LocationLogsService } from './location-logs.service';
@Controller('location-logs')
@UseGuards(JwtAuthGuard)
export class LocationLogsController { constructor(private service: LocationLogsService) {} @Get() list() { return this.service.list(); } }

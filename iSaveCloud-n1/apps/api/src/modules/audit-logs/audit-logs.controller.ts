import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuditLogsService } from './audit-logs.service';
@Controller('audit-logs')
@UseGuards(JwtAuthGuard)
export class AuditLogsController { constructor(private service: AuditLogsService) {} @Get() list() { return this.service.list(); } }

import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RecoveryReportsService } from './recovery-reports.service';
@Controller('recovery-reports')
@UseGuards(JwtAuthGuard)
export class RecoveryReportsController { constructor(private service: RecoveryReportsService) {} @Get() list() { return this.service.list(); } }

import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CloudFilesService } from './cloud-files.service';
@Controller('cloud-files')
@UseGuards(JwtAuthGuard)
export class CloudFilesController { constructor(private service: CloudFilesService) {} @Get() list() { return this.service.list(); } }

import { Controller, Get } from '@nestjs/common';
import { BackupService } from './backup.service';
@Controller('backup')
export class BackupController {
  constructor(private service: BackupService) {}
  @Get('status') status() { return this.service.status(); }
}

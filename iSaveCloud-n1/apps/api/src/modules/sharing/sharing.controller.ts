import { Controller, Get } from '@nestjs/common';
import { SharingService } from './sharing.service';
@Controller('sharing')
export class SharingController {
  constructor(private service: SharingService) {}
  @Get('status') status() { return this.service.status(); }
}

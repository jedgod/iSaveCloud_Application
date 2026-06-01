import { Controller, Get } from '@nestjs/common';
import { UploadsService } from './uploads.service';
@Controller('uploads')
export class UploadsController {
  constructor(private service: UploadsService) {}
  @Get('status') status() { return this.service.status(); }
}

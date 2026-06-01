import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import { UploadsService } from './uploads.service';

@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post('multipart/initiate')
  initiate(@Req() req: any, @Body() body: { fileName: string; mimeType: string; sizeBytes: number }) {
    return this.uploads.initiate(req.user?.id ?? 'dev-user', body);
  }

  @Post('multipart/:id/part-url')
  partUrl(@Param('id') id: string, @Body() body: { partNumber: number }) {
    return this.uploads.getPartUrl(id, body.partNumber);
  }

  @Post('multipart/:id/complete')
  complete(@Param('id') id: string, @Body() body: { parts: { ETag: string; PartNumber: number }[] }) {
    return this.uploads.complete(id, body.parts);
  }

  @Post('multipart/:id/abort')
  abort(@Param('id') id: string) {
    return this.uploads.abort(id);
  }
}

import { Injectable } from '@nestjs/common';

@Injectable()
export class OcrPipelineService {
  async extractText(fileId: string) { return { fileId, text: '', provider: 'placeholder' }; }
}

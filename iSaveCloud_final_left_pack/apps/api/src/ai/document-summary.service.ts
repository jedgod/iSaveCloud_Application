import { Injectable } from '@nestjs/common';

@Injectable()
export class DocumentSummaryService {
  async summarize(text: string) { return { summary: text.slice(0, 500), model: 'placeholder' }; }
}

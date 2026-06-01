import { Injectable } from '@nestjs/common';
import { OcrService } from './ocr.service.js';
import { SmartTaggingService } from './smart-tagging.service.js';
import { SummaryService } from './summary.service.js';
import { DuplicateDetectionService } from './duplicate-detection.service.js';
import { SemanticSearchService } from './semantic-search.service.js';

@Injectable()
export class AiService {
  constructor(
    private readonly ocr: OcrService,
    private readonly tags: SmartTaggingService,
    private readonly summary: SummaryService,
    private readonly duplicates: DuplicateDetectionService,
    private readonly search: SemanticSearchService,
  ) {}

  async analyzeFile(fileId: string) {
    const extractedText = await this.ocr.extractTextForFile(fileId);
    const suggestedTags = await this.tags.generateTags(extractedText);
    const documentSummary = await this.summary.summarize(extractedText);
    const duplicateReport = await this.duplicates.checkDuplicate(fileId, extractedText);

    await this.search.indexFile({
      id: fileId,
      text: extractedText,
      tags: suggestedTags,
      summary: documentSummary,
    });

    return {
      fileId,
      status: 'analyzed',
      extractedTextPreview: extractedText.slice(0, 500),
      suggestedTags,
      summary: documentSummary,
      duplicateReport,
    };
  }

  summarizeText(text: string) {
    return this.summary.summarize(text);
  }
}

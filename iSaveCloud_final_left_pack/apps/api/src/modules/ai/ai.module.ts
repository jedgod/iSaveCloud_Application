import { Module } from '@nestjs/common';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
import { SmartTaggingService } from './smart-tagging.service.js';
import { SummaryService } from './summary.service.js';
import { DuplicateDetectionService } from './duplicate-detection.service.js';
import { OcrService } from './ocr.service.js';

@Module({
  controllers: [AiController],
  providers: [
    AiService,
    SemanticSearchService,
    SmartTaggingService,
    SummaryService,
    DuplicateDetectionService,
    OcrService,
  ],
  exports: [
    AiService,
    SemanticSearchService,
    SmartTaggingService,
    SummaryService,
    DuplicateDetectionService,
    OcrService,
  ],
})
export class AiModule {}

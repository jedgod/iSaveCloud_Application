import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { SemanticSearchService } from './semantic-search.service';
import { SmartTaggingService } from './smart-tagging.service';
import { SummaryService } from './summary.service';
import { DuplicateDetectionService } from './duplicate-detection.service';
import { OcrService } from './ocr.service';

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

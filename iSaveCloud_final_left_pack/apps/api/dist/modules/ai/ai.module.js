var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from '@nestjs/common';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
import { SmartTaggingService } from './smart-tagging.service.js';
import { SummaryService } from './summary.service.js';
import { DuplicateDetectionService } from './duplicate-detection.service.js';
import { OcrService } from './ocr.service.js';
let AiModule = class AiModule {
};
AiModule = __decorate([
    Module({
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
], AiModule);
export { AiModule };
//# sourceMappingURL=ai.module.js.map
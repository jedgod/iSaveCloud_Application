var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from '@nestjs/common';
import { OcrService } from './ocr.service.js';
import { SmartTaggingService } from './smart-tagging.service.js';
import { SummaryService } from './summary.service.js';
import { DuplicateDetectionService } from './duplicate-detection.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
let AiService = class AiService {
    ocr;
    tags;
    summary;
    duplicates;
    search;
    constructor(ocr, tags, summary, duplicates, search) {
        this.ocr = ocr;
        this.tags = tags;
        this.summary = summary;
        this.duplicates = duplicates;
        this.search = search;
    }
    async analyzeFile(fileId) {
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
    summarizeText(text) {
        return this.summary.summarize(text);
    }
};
AiService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [OcrService,
        SmartTaggingService,
        SummaryService,
        DuplicateDetectionService,
        SemanticSearchService])
], AiService);
export { AiService };
//# sourceMappingURL=ai.service.js.map
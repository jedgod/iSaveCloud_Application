import { OcrService } from './ocr.service.js';
import { SmartTaggingService } from './smart-tagging.service.js';
import { SummaryService } from './summary.service.js';
import { DuplicateDetectionService } from './duplicate-detection.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
export declare class AiService {
    private readonly ocr;
    private readonly tags;
    private readonly summary;
    private readonly duplicates;
    private readonly search;
    constructor(ocr: OcrService, tags: SmartTaggingService, summary: SummaryService, duplicates: DuplicateDetectionService, search: SemanticSearchService);
    analyzeFile(fileId: string): Promise<{
        fileId: string;
        status: string;
        extractedTextPreview: string;
        suggestedTags: string[];
        summary: string;
        duplicateReport: {
            fileId: string;
            contentHash: string;
            duplicateFound: boolean;
            matchedFileId: null;
            confidence: number;
        };
    }>;
    summarizeText(text: string): Promise<string>;
}

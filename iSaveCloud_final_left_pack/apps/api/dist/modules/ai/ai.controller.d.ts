import { AiService } from './ai.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
export declare class AiController {
    private readonly ai;
    private readonly search;
    constructor(ai: AiService, search: SemanticSearchService);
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
    searchFiles(query?: string): Promise<{
        fileId: string;
        summary: string;
        tags: string[];
    }[]>;
    summarizeText(body: {
        text: string;
    }): Promise<string>;
}

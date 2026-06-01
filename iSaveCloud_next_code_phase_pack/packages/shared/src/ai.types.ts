export type AiJobType =
  | 'OCR'
  | 'SUMMARY'
  | 'TAGGING'
  | 'DUPLICATE_SCAN'
  | 'SEMANTIC_INDEX';

export type AiAnalysisResult = {
  fileId: string;
  status: 'analyzed' | 'queued' | 'failed';
  extractedTextPreview?: string;
  suggestedTags?: string[];
  summary?: string;
  duplicateReport?: {
    duplicateFound: boolean;
    matchedFileId?: string | null;
    confidence?: number;
  };
};

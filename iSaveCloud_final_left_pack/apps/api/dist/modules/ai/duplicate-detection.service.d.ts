export declare class DuplicateDetectionService {
    checkDuplicate(fileId: string, text: string): Promise<{
        fileId: string;
        contentHash: string;
        duplicateFound: boolean;
        matchedFileId: null;
        confidence: number;
    }>;
}

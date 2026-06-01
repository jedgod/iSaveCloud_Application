export declare class OcrService {
    private readonly logger;
    private readonly s3;
    private readonly textract;
    extractTextForFile(fileId: string): Promise<string>;
    private runTextract;
}

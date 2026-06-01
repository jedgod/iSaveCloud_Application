export declare class S3StorageService {
    private client;
    private bucket;
    createMultipart(key: string, contentType: string): Promise<{
        uploadId: string;
    }>;
    presignPart(key: string, uploadId: string, partNumber: number): Promise<string>;
    completeMultipart(key: string, uploadId: string, parts: {
        ETag: string;
        PartNumber: number;
    }[]): Promise<import("@aws-sdk/client-s3").CompleteMultipartUploadCommandOutput>;
    abortMultipart(key: string, uploadId: string): Promise<import("@aws-sdk/client-s3").AbortMultipartUploadCommandOutput>;
    presignDownload(key: string): Promise<string>;
    putBuffer(key: string, body: Buffer, contentType: string): Promise<import("@aws-sdk/client-s3").PutObjectCommandOutput>;
}

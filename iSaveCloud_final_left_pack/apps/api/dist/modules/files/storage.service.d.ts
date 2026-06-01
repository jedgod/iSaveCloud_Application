export declare class StorageService {
    private readonly bucket;
    private readonly client;
    createUploadUrl(key: string, contentType: string): Promise<string>;
    createDownloadUrl(key: string): Promise<string>;
    deleteObject(key: string): Promise<void>;
}

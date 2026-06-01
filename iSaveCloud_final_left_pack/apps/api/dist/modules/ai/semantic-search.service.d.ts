import { OnModuleInit } from '@nestjs/common';
export type IndexedFile = {
    id: string;
    text: string;
    tags: string[];
    summary: string;
};
export declare class SemanticSearchService implements OnModuleInit {
    private readonly logger;
    private readonly client;
    private index;
    constructor();
    onModuleInit(): Promise<void>;
    indexFile(file: IndexedFile): Promise<{
        indexed: boolean;
        id: string;
    }>;
    search(query: string): Promise<{
        fileId: string;
        summary: string;
        tags: string[];
    }[]>;
}

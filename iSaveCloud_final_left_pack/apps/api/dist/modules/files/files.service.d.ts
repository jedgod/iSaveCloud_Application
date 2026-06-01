import { PrismaService } from "../../prisma/prisma.service.js";
import { StorageService } from "./storage.service.js";
export declare class FilesService {
    private readonly prisma;
    private readonly storage;
    constructor(prisma: PrismaService, storage: StorageService);
    list(userId: string, folderId?: string): import("@prisma/client").Prisma.PrismaPromise<{
        name: string;
        id: string;
        createdAt: Date;
        updatedAt: Date;
        ownerId: string;
        folderId: string | null;
        mimeType: string;
        size: number;
        storageKey: string;
        status: import("@prisma/client").$Enums.FileStatus;
        deletedAt: Date | null;
    }[]>;
    createUploadUrl(userId: string, input: {
        fileName: string;
        contentType: string;
        size: number;
        folderId?: string;
    }): Promise<{
        file: {
            name: string;
            id: string;
            createdAt: Date;
            updatedAt: Date;
            ownerId: string;
            folderId: string | null;
            mimeType: string;
            size: number;
            storageKey: string;
            status: import("@prisma/client").$Enums.FileStatus;
            deletedAt: Date | null;
        };
        uploadUrl: string;
        method: string;
        expiresInSeconds: number;
    }>;
    completeUpload(userId: string, id: string): Promise<{
        name: string;
        id: string;
        createdAt: Date;
        updatedAt: Date;
        ownerId: string;
        folderId: string | null;
        mimeType: string;
        size: number;
        storageKey: string;
        status: import("@prisma/client").$Enums.FileStatus;
        deletedAt: Date | null;
    }>;
    downloadUrl(userId: string, id: string): Promise<{
        downloadUrl: string;
        expiresInSeconds: number;
    }>;
    trash(userId: string, id: string): Promise<{
        name: string;
        id: string;
        createdAt: Date;
        updatedAt: Date;
        ownerId: string;
        folderId: string | null;
        mimeType: string;
        size: number;
        storageKey: string;
        status: import("@prisma/client").$Enums.FileStatus;
        deletedAt: Date | null;
    }>;
    private findOwnedFile;
}

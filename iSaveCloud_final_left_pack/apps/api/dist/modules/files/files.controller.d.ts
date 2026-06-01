import { RequestUser } from "../../common/current-user.decorator.js";
import { FilesService } from "./files.service.js";
export declare class FilesController {
    private readonly files;
    constructor(files: FilesService);
    list(user: RequestUser, folderId?: string): import("@prisma/client").Prisma.PrismaPromise<{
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
    createUploadUrl(user: RequestUser, body: {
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
    completeUpload(user: RequestUser, id: string): Promise<{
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
    downloadUrl(user: RequestUser, id: string): Promise<{
        downloadUrl: string;
        expiresInSeconds: number;
    }>;
    remove(user: RequestUser, id: string): Promise<{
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
}

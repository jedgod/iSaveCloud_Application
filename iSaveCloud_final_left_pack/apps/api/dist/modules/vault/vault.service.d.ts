import { PrismaService } from "../../prisma/prisma.service.js";
export declare class VaultService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    list(userId: string): import("@prisma/client").Prisma.PrismaPromise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        title: string;
        category: string;
    }[]>;
    create(userId: string, input: {
        title: string;
        category: string;
        secret: string;
    }): Promise<{
        id: string;
        createdAt: Date;
        title: string;
        category: string;
    }>;
    unlock(userId: string, _pin: string): Promise<{
        id: string;
        title: string;
        category: string;
        secret: string;
    }[]>;
    private key;
    private encrypt;
    private decrypt;
}

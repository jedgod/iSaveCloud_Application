import { RequestUser } from "../../common/current-user.decorator.js";
import { VaultService } from "./vault.service.js";
export declare class VaultController {
    private readonly vault;
    constructor(vault: VaultService);
    list(user: RequestUser): import("@prisma/client").Prisma.PrismaPromise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        title: string;
        category: string;
    }[]>;
    create(user: RequestUser, body: {
        title: string;
        category: string;
        secret: string;
    }): Promise<{
        id: string;
        createdAt: Date;
        title: string;
        category: string;
    }>;
    unlock(user: RequestUser, body: {
        pin: string;
    }): Promise<{
        id: string;
        title: string;
        category: string;
        secret: string;
    }[]>;
}

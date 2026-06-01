import { RequestUser } from "../../common/current-user.decorator.js";
export declare class SharingController {
    private readonly shares;
    list(user: RequestUser): any[];
    createLink(user: RequestUser, body: {
        fileId: string;
        expiresInDays?: number;
    }): {
        id: `${string}-${string}-${string}-${string}-${string}`;
        ownerId: string;
        fileId: string;
        url: string;
        expiresAt: string | null;
        createdAt: string;
    };
}

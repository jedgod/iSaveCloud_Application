import { RequestUser } from "../../common/current-user.decorator.js";
export declare class DevicesController {
    private readonly memoryDevices;
    list(user: RequestUser): any[];
    register(user: RequestUser, body: {
        name: string;
        platform: string;
    }): {
        id: `${string}-${string}-${string}-${string}-${string}`;
        userId: string;
        name: string;
        platform: string;
        trusted: boolean;
        createdAt: string;
    };
}

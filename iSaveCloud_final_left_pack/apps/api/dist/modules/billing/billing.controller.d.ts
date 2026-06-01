import { RequestUser } from "../../common/current-user.decorator.js";
export declare class BillingController {
    plans(): {
        id: string;
        name: string;
        storageGb: number;
        price: number;
    }[];
    subscription(user: RequestUser): {
        userId: string;
        plan: string;
        status: string;
        storageGb: number;
    };
    checkout(user: RequestUser, body: {
        planId: string;
    }): {
        checkoutUrl: string;
        note: string;
    };
}

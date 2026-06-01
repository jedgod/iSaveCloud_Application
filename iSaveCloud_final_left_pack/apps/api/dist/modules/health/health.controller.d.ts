export declare class HealthController {
    live(): {
        status: string;
        service: string;
        uptime: number;
    };
    ready(): {
        status: string;
        checks: {
            api: boolean;
        };
    };
}

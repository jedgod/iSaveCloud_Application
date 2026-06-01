type AuditEvent = {
    actorId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    ip?: string;
    metadata?: Record<string, unknown>;
};
export declare class AuditService {
    record(event: AuditEvent): Promise<{
        recorded: boolean;
    }>;
}
export {};

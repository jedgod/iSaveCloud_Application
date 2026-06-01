import { Injectable } from '@nestjs/common';

type AuditEvent = {
  actorId?: string;
  action: string;
  entityType: string;
  entityId?: string;
  ip?: string;
  metadata?: Record<string, unknown>;
};

@Injectable()
export class AuditService {
  async record(event: AuditEvent) {
    // Replace console with Prisma AuditLog create in production integration.
    console.log('[AUDIT]', JSON.stringify({ ...event, createdAt: new Date().toISOString() }));
    return { recorded: true };
  }
}

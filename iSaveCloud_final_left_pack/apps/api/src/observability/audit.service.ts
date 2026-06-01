import { Injectable, Logger } from '@nestjs/common';

export type AuditEvent = {
  actorId?: string;
  tenantId?: string;
  action: string;
  resource: string;
  resourceId?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
};

@Injectable()
export class AuditService {
  private logger = new Logger(AuditService.name);
  async record(event: AuditEvent) {
    this.logger.log(JSON.stringify({ type: 'audit', ts: new Date().toISOString(), ...event }));
    return event;
  }
  async exportForSiem(events: AuditEvent[]) {
    const url = process.env.SIEM_WEBHOOK_URL;
    if (!url) return { sent: false, reason: 'SIEM_WEBHOOK_URL missing', count: events.length };
    // Wire fetch/axios here in production.
    return { sent: true, count: events.length };
  }
}

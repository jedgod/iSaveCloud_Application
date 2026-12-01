import {Injectable} from '@nestjs/common';
import {createHash} from 'crypto';
import {PrismaService, Tx} from './prisma.service';

export type AuditInput = {
  tenantId: string;
  deviceId?: string | null;
  actorId: string;
  action: string;
  outcome: 'ACCEPTED' | 'DENIED' | 'SUCCEEDED' | 'FAILED';
  reason?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
};

// Anything that looks like a credential is dropped before it can reach the audit table or its exports.
const SECRET_KEY = /token|secret|password|magic|unlock|key|authorization|signature|cert/i;
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)]));
  }
  return typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}…` : value;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function chainHash(prevHash: string | null, event: Record<string, unknown>): string {
  return createHash('sha256').update(`${prevHash ?? ''}|${canonical(event)}`).digest('hex');
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Append inside the caller's transaction so the audit row commits or rolls back together with the change it records. */
  async record(tx: Tx, input: AuditInput): Promise<void> {
    // Serialise appends per tenant so the chain has one well-defined order.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mdm-audit:${input.tenantId}`}))`;
    const last = await tx.mdmAuditEvent.findFirst({where: {tenantId: input.tenantId}, orderBy: [{createdAt: 'desc'}, {id: 'desc'}], select: {hash: true}});
    const createdAt = new Date();
    const metadata = input.metadata ? (redact(input.metadata) as object) : undefined;
    const body = {tenantId: input.tenantId, deviceId: input.deviceId ?? null, actorId: input.actorId, action: input.action, outcome: input.outcome, reason: input.reason ?? null, correlationId: input.correlationId ?? null, metadata: metadata ?? null, createdAt: createdAt.toISOString()};
    await tx.mdmAuditEvent.create({
      data: {tenantId: input.tenantId, deviceId: input.deviceId ?? null, actorId: input.actorId, action: input.action, outcome: input.outcome, reason: input.reason, correlationId: input.correlationId, metadata, createdAt, prevHash: last?.hash ?? null, hash: chainHash(last?.hash ?? null, body)},
    });
  }

  /** Re-derives the chain for a tenant. Returns the first broken link, or null when intact. */
  async verifyChain(tenantId: string): Promise<{brokenAt: string} | null> {
    const events = await this.prisma.asTenant(tenantId, tx => tx.mdmAuditEvent.findMany({where: {tenantId}, orderBy: [{createdAt: 'asc'}, {id: 'asc'}]}));
    let prev: string | null = null;
    for (const event of events) {
      const body = {tenantId: event.tenantId, deviceId: event.deviceId, actorId: event.actorId, action: event.action, outcome: event.outcome, reason: event.reason ?? null, correlationId: event.correlationId ?? null, metadata: event.metadata ?? null, createdAt: event.createdAt.toISOString()};
      // device_id is nulled by the FK when a device is deleted, which the hash must tolerate: it is checked with and without it.
      const ok = event.prevHash === prev && [body, {...body, deviceId: null}].some(candidate => chainHash(prev, candidate) === event.hash);
      if (!ok) return {brokenAt: event.id};
      prev = event.hash;
    }
    return null;
  }
}

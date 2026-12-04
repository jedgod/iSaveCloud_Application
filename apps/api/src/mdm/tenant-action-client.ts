import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Forwards authenticated tenant actions to the authoritative MDM command center. */
@Injectable()
export class TenantActionClient {
  constructor(private readonly prisma: PrismaService) {}

  async submit(input: {
    authorization?: string;
    deviceId: string;
    userId: string;
    type: 'DeviceLock' | 'EnableLostMode' | 'DisableLostMode';
    params?: Record<string, unknown>;
    idempotencyKey: string;
    recoveryCaseId?: string;
    currentDeviceId?: string;
  }) {
    const base = String(process.env.MDM_SERVICE_URL || '').trim().replace(/\/$/, '');
    if (!base) throw new ServiceUnavailableException('Tenant MDM command center is not configured');
    if (!input.authorization?.startsWith('Bearer ')) throw new ServiceUnavailableException('Authenticated tenant session required');
    try {
      const linked = await this.prisma.$queryRawUnsafe<Array<{id: string}>>(
        `SELECT id::text AS id FROM mdm.device WHERE legacy_device_id = $1 AND user_id = $2 AND status IN ('ACTIVE','LOST','NONCOMPLIANT') AND enrollment_state IN ('OWNER_VERIFIED','POLICY_PENDING','POLICY_VERIFIED') LIMIT 1`,
        input.deviceId, input.userId,
      );
      if (!linked[0]?.id) throw new ServiceUnavailableException('Device is not enrolled in Tenant MDM');
      const response = await fetch(`${base}/api/mdm/commands`, {
        method: 'POST',
        headers: {
          authorization: input.authorization,
          'content-type': 'application/json',
          'idempotency-key': input.idempotencyKey,
          ...(input.currentDeviceId ? {'x-current-device-id': input.currentDeviceId} : {}),
        },
        body: JSON.stringify({ deviceId: linked[0].id, type: input.type, params: input.params ?? {}, ...(input.recoveryCaseId ? {recoveryCaseId: input.recoveryCaseId} : {}) }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.text();
      if (!response.ok) throw new ServiceUnavailableException(body || 'MDM command request was rejected');
      return JSON.parse(body);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException('Tenant MDM command center is unavailable');
    }
  }
}

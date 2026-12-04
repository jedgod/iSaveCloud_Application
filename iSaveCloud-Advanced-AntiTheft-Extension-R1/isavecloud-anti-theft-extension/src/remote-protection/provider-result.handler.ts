import { Injectable, Inject } from '@nestjs/common';
import { RemoteActionRepository, RemoteActionStatus } from './interfaces/ports';
import { REMOTE_PROTECTION_PORTS } from './remote-protection.tokens';

/** Call only after the Apple MDM check-in/command response or verified Android
 * Management API/Pub/Sub state has been authenticated and correlated to commandId.
 */
@Injectable()
export class RemoteProviderResultHandler {
  constructor(
    @Inject(REMOTE_PROTECTION_PORTS.actions)
    private readonly actions: RemoteActionRepository,
  ) {}

  async onVerifiedProviderResult(input: {
    tenantId: string;
    actionId: string;
    result: 'ACKNOWLEDGED' | 'FAILED' | 'EXPIRED';
    safeReasonCode?: string;
  }): Promise<void> {
    const status: RemoteActionStatus = input.result;
    await this.actions.setStatus(input.tenantId, input.actionId, status, input.safeReasonCode);
  }
}

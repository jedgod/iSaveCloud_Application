import { ForbiddenException, Injectable, Inject, NotFoundException } from '@nestjs/common';
import { EntitlementReader, ManagedDeviceRepository, RemoteAction, PlatformProtectionAdapter } from './interfaces/ports';
import { DeviceActionPolicyService } from './policy/device-action-policy.service';
import { REMOTE_PROTECTION_PORTS } from './remote-protection.tokens';

/**
 * MUST be called by the BullMQ worker immediately before provider dispatch.
 * Queue-time authorization alone is insufficient because subscription, ownership,
 * enrollment, risk, or device capabilities may change while a command is queued.
 */
@Injectable()
export class RemoteActionDispatchAuthorizationService {
  constructor(
    @Inject(REMOTE_PROTECTION_PORTS.devices) private readonly devices: ManagedDeviceRepository,
    @Inject(REMOTE_PROTECTION_PORTS.entitlements) private readonly entitlements: EntitlementReader,
    @Inject(REMOTE_PROTECTION_PORTS.platformAdapter) private readonly adapter: PlatformProtectionAdapter,
    private readonly policy: DeviceActionPolicyService,
  ) {}

  async authorize(input: { tenantId: string; deviceId: string; action: RemoteAction }) {
    const device = await this.devices.findForTenant(input.tenantId, input.deviceId);
    if (!device) throw new NotFoundException('Managed device not found at dispatch time.');
    this.policy.assertAllowed(device, input.action);
    await this.entitlements.assertAllowed(input.tenantId, input.action, device);
    if (!this.adapter.supports(device, input.action)) {
      throw new ForbiddenException('Provider capability changed; command will not be dispatched.');
    }
    return device;
  }
}

import { ForbiddenException, Injectable } from '@nestjs/common';
import { ManagedDevice, PlatformProtectionAdapter, RemoteAction } from '../interfaces/ports';

/**
 * Provider-neutral adapter shell. Bind these ports to the already-tested R2
 * Apple MDM and Android Management API services. Keeping provider command names
 * inside those services avoids inventing unsupported wire commands here.
 */
export interface ExistingAppleMdmPort {
  supportsAction(deviceId: string, action: RemoteAction): boolean;
  enqueueAction(deviceId: string, action: RemoteAction, actionId: string): Promise<{ commandId: string }>;
  applySupervisedResetRestrictions(deviceId: string, actionId: string): Promise<{ commandId: string }>;
}

export interface ExistingAndroidEnterprisePort {
  supportsAction(deviceId: string, action: RemoteAction): boolean;
  enqueueAction(deviceId: string, action: RemoteAction, actionId: string): Promise<{ commandId: string }>;
  applyEnterpriseResetProtection(deviceId: string, actionId: string): Promise<{ commandId: string }>;
}

@Injectable()
export class ExistingPlatformProtectionAdapter implements PlatformProtectionAdapter {
  constructor(
    private readonly apple: ExistingAppleMdmPort,
    private readonly android: ExistingAndroidEnterprisePort,
  ) {}

  supports(device: ManagedDevice, action: RemoteAction): boolean {
    if (action === 'APPLY_RESET_HARDENING') {
      if (device.platform === 'APPLE') {
        return device.supervised && device.enrollmentMode === 'APPLE_SUPERVISED_ADE';
      }
      return ['ANDROID_FULLY_MANAGED', 'ANDROID_DEDICATED'].includes(device.enrollmentMode);
    }
    return device.platform === 'APPLE'
      ? this.apple.supportsAction(device.id, action)
      : this.android.supportsAction(device.id, action);
  }

  async prepareResetHardening(device: ManagedDevice, requestedBy: string, actionId: string): Promise<{ commandId: string }> {
    // requestedBy is deliberately not used to construct a provider policy. It is
    // recorded by the service's append-only audit writer. Provider-specific reset
    // restrictions and EFRP account configuration come from verified tenant policy.
    void requestedBy;
    if (!this.supports(device, 'APPLY_RESET_HARDENING')) {
      throw new ForbiddenException('Reset hardening is unsupported for this enrollment.');
    }
    return device.platform === 'APPLE'
      ? this.apple.applySupervisedResetRestrictions(device.id, actionId)
      : this.android.applyEnterpriseResetProtection(device.id, actionId);
  }
}

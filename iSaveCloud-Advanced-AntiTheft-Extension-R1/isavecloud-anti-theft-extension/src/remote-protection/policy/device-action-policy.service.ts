import { ForbiddenException, Injectable } from '@nestjs/common';
import { ManagedDevice, RemoteAction } from '../interfaces/ports';

const HIGH_RISK_ACTIONS = new Set<RemoteAction>([
  'LOCK',
  'ENABLE_LOST_MODE',
  'REQUEST_LOCATION',
  'PLAY_ALARM',
  'APPLY_RESET_HARDENING',
  'ERASE_DEVICE',
]);

@Injectable()
export class DeviceActionPolicyService {
  assertAllowed(device: ManagedDevice, action: RemoteAction): void {
    if (!device.enrollmentActive) {
      throw new ForbiddenException('Device is not actively enrolled in management.');
    }

    // This MDM path never exercises corporate control over a personal BYOD device.
    if (device.ownership !== 'CORPORATE_OWNED' && action !== 'DISABLE_LOST_MODE') {
      throw new ForbiddenException('This remote MDM action is unavailable for personal BYOD devices.');
    }

    if (device.riskScore >= 80 && HIGH_RISK_ACTIONS.has(action)) {
      throw new ForbiddenException('High-risk account state blocks this remote action.');
    }

    if (action === 'ENABLE_LOST_MODE' || action === 'REQUEST_LOCATION') {
      const eligibleApple = device.platform === 'APPLE' &&
        device.enrollmentMode === 'APPLE_SUPERVISED_ADE' && device.supervised;
      const eligibleAndroid = device.platform === 'ANDROID' &&
        ['ANDROID_FULLY_MANAGED', 'ANDROID_DEDICATED'].includes(device.enrollmentMode);
      if (!eligibleApple && !eligibleAndroid) {
        throw new ForbiddenException('This enrollment class does not support this Lost Mode/location workflow.');
      }
    }

    if (action === 'APPLY_RESET_HARDENING') {
      const eligibleAndroid = device.platform === 'ANDROID' &&
        ['ANDROID_FULLY_MANAGED', 'ANDROID_DEDICATED'].includes(device.enrollmentMode);
      const eligibleApple = device.platform === 'APPLE' &&
        device.enrollmentMode === 'APPLE_SUPERVISED_ADE' && device.supervised;
      if (!eligibleAndroid && !eligibleApple) {
        throw new ForbiddenException('Reset-hardening policy requires an eligible corporate-managed enrollment.');
      }
    }

    if (action === 'ERASE_DEVICE' && device.ownership !== 'CORPORATE_OWNED') {
      throw new ForbiddenException('Full-device erase is restricted to company-owned devices.');
    }

    if ((action === 'REQUEST_LOCATION' || action === 'PLAY_ALARM') && !device.lostModeActive) {
      throw new ForbiddenException('Activate the supported Lost Mode workflow before requesting its location or sound.');
    }

    if (action === 'DISABLE_LOST_MODE' && !device.lostModeActive) {
      throw new ForbiddenException('Lost Mode is not active on this device.');
    }
  }
}

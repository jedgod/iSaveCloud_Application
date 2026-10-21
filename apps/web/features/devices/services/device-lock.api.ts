import {deviceRequest} from './device-api-client';

export type LockDevicePayload = {
  currentDeviceId?: string;
  requirePin?: boolean;
  disableBiometricBypass?: boolean;
  recoveryMessage?: string;
  callbackNumber?: string;
  enableSirenAfterLock?: boolean;
  evidenceModeEnabled?: boolean;
  disableUsbDebugging?: boolean;
  triggerLostMode?: boolean;
  preventAgentLogout?: boolean;
  autoLockAt?: string;
};

export const deviceLockApi = {
  lockNow: (deviceId: string, payload: LockDevicePayload) =>
    deviceRequest(`/devices/${deviceId}/lock`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPolicy: (deviceId: string) =>
    deviceRequest(`/devices/${deviceId}/lock-policy`),
};

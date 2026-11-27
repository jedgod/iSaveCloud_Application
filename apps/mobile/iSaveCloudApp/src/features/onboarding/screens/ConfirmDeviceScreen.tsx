import React from 'react';
import RegisterDeviceScreen from '../../devices/RegisterDeviceScreen';
import type {DetectedDevice, RegisteredDevice} from '../onboarding.types';

type Props = {token: string; detectedDevice: DetectedDevice; onDone: (device: RegisteredDevice) => void};

// Compatibility screen only: no retired registration endpoint, trust toggle, or checkbox shortcut.
export default function ConfirmDeviceScreen({token, onDone}: Props): React.JSX.Element {
  return <RegisterDeviceScreen scrollable token={token} onRegistered={device => {
    if (!device?.id) return;
    onDone({id: device.id, uniqueDeviceId: device.uniqueDeviceId || device.id,
      displayName: device.name || device.deviceName || 'Registered device', trusted: false,
      status: device.registrationStatus || 'PENDING_OWNERSHIP_VERIFICATION'});
  }} />;
}

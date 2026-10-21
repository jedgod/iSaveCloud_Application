import React, {useState} from 'react';

import RecoveryPinScreen from './screens/RecoveryPinScreen';
import BiometricsScreen from './screens/BiometricsScreen';
import RecoverySecretScreen from './screens/RecoverySecretScreen';
import PermissionsScreen from './screens/PermissionsScreen';
import CompleteScreen from './screens/CompleteScreen';
import RegisterDeviceScreen from '../devices/RegisterDeviceScreen';
import type {OnboardingStatus, RegisteredDevice} from './onboarding.types';

type Step = 'recovery-pin' | 'biometrics' | 'recovery-secret' | 'detect-device' | 'permissions' | 'complete';

type Props = {
  token: string;
  initialStatus?: OnboardingStatus;
  onComplete: () => void;
};

function initialStep(status?: OnboardingStatus): Step {
  if (!status) return 'recovery-pin';
  if (!status.recoveryPinCreated) return 'recovery-pin';
  if (!status.biometricPreferenceSet) return 'biometrics';
  if (!status.recoverySecretIssued) return 'recovery-secret';
  return 'detect-device';
}

export default function OnboardingFlow({token, initialStatus, onComplete}: Props): React.JSX.Element {
  const [step, setStep] = useState<Step>(() => initialStep(initialStatus));
  const [registeredDevice, setRegisteredDevice] = useState<RegisteredDevice | null>(null);

  switch (step) {
    case 'biometrics':
      return <BiometricsScreen token={token} onDone={() => setStep('recovery-secret')} />;
    case 'recovery-secret':
      return <RecoverySecretScreen token={token} onDone={() => setStep('detect-device')} />;
    case 'detect-device':
      return (
        <RegisterDeviceScreen
          scrollable
          token={token}
          onRegistered={device => {
            if (device?.id) {
              setRegisteredDevice({
                id: device.id,
                uniqueDeviceId: device.uniqueDeviceId || device.id,
                displayName: device.name || device.deviceName || 'Registered Device',
                trusted: device.trustStatus === 'trusted',
                status: device.registrationStatus || device.status || 'PENDING_OWNERSHIP_VERIFICATION',
              });
            }
            setStep('permissions');
          }}
        />
      );
    case 'permissions':
      return <PermissionsScreen token={token} onDone={() => setStep('complete')} />;
    case 'complete':
      return <CompleteScreen registeredDevice={registeredDevice} onOpenDashboard={onComplete} />;
    default:
      return <RecoveryPinScreen token={token} onDone={() => setStep('biometrics')} />;
  }
}

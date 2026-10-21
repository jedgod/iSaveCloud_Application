export type DetectedDevice = {
  platform: string;
  deviceName: string;
  manufacturer: string | null;
  brand: string | null;
  modelName: string | null;
  osName: string | null;
  osVersion: string | null;
  appVersion: string | null;
  installationId: string | null;
  isPhysicalDevice: boolean;
};

export type RegisteredDevice = {
  id: string;
  uniqueDeviceId: string;
  displayName: string;
  trusted: boolean;
  status: string;
};

export type OnboardingStatus = {
  onboardingComplete: boolean;
  recoveryPinCreated: boolean;
  biometricPreferenceSet: boolean;
  biometricPreferenceEnabled?: boolean;
  recoverySecretIssued: boolean;
};

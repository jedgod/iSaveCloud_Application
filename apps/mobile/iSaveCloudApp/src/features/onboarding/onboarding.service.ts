import * as Application from 'expo-application';
import * as Device from 'expo-device';
import {Platform} from 'react-native';
import {getInstallationIdentity} from '../../security/deviceIdentity';
import {apiRequest} from '../../services/api';
import type {DetectedDevice, OnboardingStatus, RegisteredDevice} from './onboarding.types';

export async function getOnboardingStatus(token: string): Promise<OnboardingStatus> {
  return apiRequest('/onboarding/status', {token});
}

export async function createRecoveryPin(token: string, pin: string): Promise<void> {
  await apiRequest('/onboarding/recovery-pin', {body: {pin}, method: 'POST', token});
}

export async function updateBiometricPreference(token: string, enabled: boolean): Promise<void> {
  await apiRequest('/onboarding/biometric-preference', {body: {enabled}, method: 'POST', token});
}

export async function requestRecoverySecret(token: string): Promise<{recoverySecret: string}> {
  return apiRequest('/onboarding/recovery-secret', {body: {}, method: 'POST', token});
}

export async function markRecoverySecretViewed(token: string): Promise<void> {
  await apiRequest('/onboarding/recovery-secret/viewed', {body: {}, method: 'POST', token});
}

export async function completeOnboarding(
  token: string,
  input: {locationPermissionGranted: boolean; notificationPermissionGranted: boolean},
): Promise<void> {
  await apiRequest('/onboarding/complete', {body: input, method: 'POST', token});
}

export async function detectCurrentDevice(): Promise<DetectedDevice> {
  const {installationId} = await getInstallationIdentity();

  return {
    platform: Platform.OS,
    deviceName: Device.deviceName ?? 'My Device',
    manufacturer: Device.manufacturer ?? null,
    brand: Device.brand ?? null,
    modelName: Device.modelName ?? null,
    osName: Device.osName ?? Platform.OS,
    osVersion: Device.osVersion ?? null,
    appVersion: Application.nativeApplicationVersion ?? null,
    installationId,
    isPhysicalDevice: Device.isDevice,
  };
}

export async function registerFirstDevice(
  token: string,
  input: {detectedDevice: DetectedDevice; displayName: string; trustedDevice: boolean},
): Promise<RegisteredDevice> {
  return apiRequest('/onboarding/register-first-device', {
    body: {
      displayName: input.displayName.trim(),
      trustedDevice: input.trustedDevice,
      device: input.detectedDevice,
    },
    method: 'POST',
    token,
  });
}

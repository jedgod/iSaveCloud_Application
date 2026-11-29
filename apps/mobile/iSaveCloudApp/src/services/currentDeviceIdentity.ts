import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import {Platform} from 'react-native';
import {getInstallationIdentity} from '../security/deviceIdentity';
import {setOfflineDeviceId} from '../offline/syncQueue';
import {apiRequest} from './api';

let cachedDeviceId = '';

/** Resolve this signed-in app install to one unique, owner-owned device record before sending agent heartbeats. */
export async function resolveCurrentDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;

  const {installationId} = await getInstallationIdentity();
  const manufacturer = Platform.OS === 'ios' ? 'Apple' : Device.manufacturer || undefined;
  // Expo exposes Android modelName as Build.MODEL (for example LM-X320), while
  // modelId is iOS-only. Keep the friendly label as the final fallback.
  const brand = Platform.OS === 'ios' ? 'Apple' : Device.brand || manufacturer;
  const modelNumber = Device.modelId || (Platform.OS === 'android' ? Device.modelName : undefined) || Device.modelName || undefined;
  if (!brand || !modelNumber || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return '';

  const appIdentifier = Application.applicationId || undefined;
  const fingerprintSource = [Platform.OS, installationId, manufacturer, modelNumber, appIdentifier].filter(Boolean).join('|');
  const deviceFingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, fingerprintSource).catch(() => undefined);
  const result = await apiRequest<{deviceId?: string | null}>('/devices/current-installation', {
    method: 'POST',
    body: {
      brand,
      deviceFingerprint,
      installationId,
      modelNumber,
      osFamily: Platform.OS === 'ios' ? 'ios' : 'android',
    },
  });
  const deviceId = String(result.deviceId || '').trim();
  if (!deviceId) return '';

  cachedDeviceId = deviceId;
  await setOfflineDeviceId(deviceId);
  return deviceId;
}

/** Keep the session cache coherent immediately after an in-app registration succeeds. */
export async function rememberCurrentDeviceId(deviceId: string): Promise<void> {
  const normalized = String(deviceId || '').trim();
  if (!normalized) return;
  cachedDeviceId = normalized;
  await setOfflineDeviceId(normalized);
}

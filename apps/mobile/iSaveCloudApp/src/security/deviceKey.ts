import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';

/**
 * Per-device request signing (R6). The private key is generated inside Android Keystore (TEE/StrongBox) and never leaves it;
 * this module only asks the keystore to sign. It deliberately imports nothing from the API client so the client can use it.
 * Canonical string (must match apps/api/src/r6/crypto.cjs): R6-V2 \n METHOD \n target \n deviceId \n timestamp \n nonce \n sha256hex(body)
 */
const OFFLINE_DEVICE_ID_KEY = 'isavecloud.offline.deviceId'; // same SecureStore entry the offline queue uses for "this device"
const keyIdKey = (deviceId: string) => `isavecloud.r6.keyId.${deviceId}`;
export const keyAlias = (deviceId: string) => `isavecloud_r6_${deviceId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}`;

// Only these device-agent calls are signed; enrollment itself and the HMAC-authenticated endpoints are not.
export const isSignedAgentPath = (path: string) =>
  /^\/(device-agent|mobile\/location|r7\/agent)\//.test(path) && !/^\/device-agent\/(attestation|commands|policies)(\/|$)/.test(path);

export async function thisDeviceId(): Promise<string> {
  return String((await SecureStore.getItemAsync(OFFLINE_DEVICE_ID_KEY)) || '');
}

export async function enrolledKeyId(deviceId: string): Promise<string | null> {
  if (Platform.OS !== 'android' || !deviceId) return null;
  const id = await SecureStore.getItemAsync(keyIdKey(deviceId));
  if (!id) return null;
  // If the keystore entry was lost (backup restore, factory reset) the stored id is stale; enrollment must be redone.
  return (await deviceControl.hasKey(keyAlias(deviceId)).catch(() => false)) ? id : null;
}

export async function rememberEnrolledKey(deviceId: string, keyId: string) {
  await SecureStore.setItemAsync(keyIdKey(deviceId), keyId);
}

export async function forgetEnrolledKey(deviceId: string) {
  await SecureStore.deleteItemAsync(keyIdKey(deviceId)).catch(() => undefined);
  await deviceControl.deleteKey(keyAlias(deviceId)).catch(() => undefined);
}

const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** Headers that sign this exact request, or null when this device has no enrolled key (unenrolled devices send no signature). */
export async function signDeviceRequest(input: {method: string; target: string; body?: string}): Promise<Record<string, string> | null> {
  const deviceId = await thisDeviceId();
  const keyId = await enrolledKeyId(deviceId);
  if (!deviceId || !keyId) return null;
  const nonce = bytesToHex(Crypto.getRandomBytes(12));
  const timestamp = String(Date.now());
  const bodyHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, input.body ?? '', {encoding: Crypto.CryptoEncoding.HEX});
  const message = ['R6-V2', input.method.toUpperCase(), input.target, deviceId, timestamp, nonce, bodyHash].join('\n');
  const signature = await deviceControl.signWithKey(keyAlias(deviceId), message);
  return {'x-r6-key-id': keyId, 'x-r6-device-id': deviceId, 'x-r6-nonce': nonce, 'x-r6-timestamp': timestamp, 'x-r6-signature': signature};
}

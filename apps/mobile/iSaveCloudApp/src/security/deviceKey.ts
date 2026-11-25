import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';
import {deviceAttest} from '../native/deviceAttest';
import {deviceControl} from '../native/deviceControl';

/**
 * Per-device request signing (R6). Android: the private key is generated inside Android Keystore (TEE/StrongBox) and never leaves it;
 * this module only asks the keystore to sign. iOS: an App Attest key in the Secure Enclave signs each request as an assertion.
 * The server's key id (a UUID) is stored under keyIdKey; the Apple key identifier is stored separately under appleKeyIdKey. It deliberately imports nothing from the API client so the client can use it.
 * Canonical string (must match apps/api/src/r6/crypto.cjs): R6-V2 \n METHOD \n target \n deviceId \n timestamp \n nonce \n sha256hex(body)
 */
const OFFLINE_DEVICE_ID_KEY = 'isavecloud.offline.deviceId'; // same SecureStore entry the offline queue uses for "this device"
const keyIdKey = (deviceId: string) => `isavecloud.r6.keyId.${deviceId}`;
const appleKeyIdKey = (deviceId: string) => `isavecloud.r6.appleKeyId.${deviceId}`;
export const keyAlias = (deviceId: string) => `isavecloud_r6_${deviceId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}`;

// Only these device-agent calls are signed; enrollment itself and the HMAC-authenticated endpoints are not.
export const isSignedAgentPath = (path: string) =>
  (/^\/(device-agent|mobile\/location|r7\/agent)\//.test(path) && !/^\/device-agent\/(attestation|commands)(\/|$)/.test(path)) ||
  path === '/devices/registration-location'; // R8.3: the phone's own registration fix is signed too

export async function thisDeviceId(): Promise<string> {
  return String((await SecureStore.getItemAsync(OFFLINE_DEVICE_ID_KEY)) || '');
}

export async function enrolledKeyId(deviceId: string): Promise<string | null> {
  if (!deviceId || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return null;
  const id = await SecureStore.getItemAsync(keyIdKey(deviceId));
  if (!id) return null;
  if (Platform.OS === 'ios') {
    // Keychain entries can outlive a reinstall while App Attest keys do not; with no Apple key id the enrollment is stale.
    return (await SecureStore.getItemAsync(appleKeyIdKey(deviceId))) ? id : null;
  }
  // If the keystore entry was lost (backup restore, factory reset) the stored id is stale; enrollment must be redone.
  return (await deviceControl.hasKey(keyAlias(deviceId)).catch(() => false)) ? id : null;
}

export async function rememberEnrolledKey(deviceId: string, keyId: string, appleKeyId?: string) {
  await SecureStore.setItemAsync(keyIdKey(deviceId), keyId);
  if (appleKeyId) await SecureStore.setItemAsync(appleKeyIdKey(deviceId), appleKeyId);
}

/** iOS: remember the App Attest key identifier before enrollment completes, so a half-finished attempt can be cleaned up. */
export async function appleKeyId(deviceId: string): Promise<string | null> {
  return SecureStore.getItemAsync(appleKeyIdKey(deviceId));
}

export async function forgetEnrolledKey(deviceId: string) {
  await SecureStore.deleteItemAsync(keyIdKey(deviceId)).catch(() => undefined);
  await SecureStore.deleteItemAsync(appleKeyIdKey(deviceId)).catch(() => undefined);
  if (Platform.OS === 'android') await deviceControl.deleteKey(keyAlias(deviceId)).catch(() => undefined);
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
  let signature: string;
  if (Platform.OS === 'ios') {
    const apple = await appleKeyId(deviceId);
    if (!apple) return null;
    try {
      signature = await deviceAttest.generateAssertion(apple, message);
    } catch (error) {
      // INVALID_KEY: the App Attest key is gone (reinstall). Forget it so the next enrollment is a rotation instead of failing forever.
      if ((error as {code?: string})?.code === 'INVALID_KEY') await forgetEnrolledKey(deviceId);
      return null;
    }
  } else {
    signature = await deviceControl.signWithKey(keyAlias(deviceId), message);
  }
  return {'x-r6-key-id': keyId, 'x-r6-device-id': deviceId, 'x-r6-nonce': nonce, 'x-r6-timestamp': timestamp, 'x-r6-signature': signature};
}

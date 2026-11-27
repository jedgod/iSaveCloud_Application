import {Platform} from 'react-native';
import {deviceAttest} from '../native/deviceAttest';
import {deviceControl} from '../native/deviceControl';
import {enrolledKeyId, forgetEnrolledKey, keyAlias, rememberEnrolledKey, thisDeviceId} from '../security/deviceKey';
import {apiRequest} from './api';
import {ApiError} from './api-errors';

/**
 * Enrolls this phone's hardware-attested signing key with the server. The server issues a single-use challenge; Android generates a
 * non-exportable Keystore key bound to it, iOS creates an App Attest key and attests it, and the server verifies the platform
 * attestation before it will accept signed requests from this device. On iOS the app sends NO public key: the server takes it from
 * the verified attestation certificate. Needs a recent owner step-up (the server answers STEP_UP_REQUIRED otherwise).
 */
export type EnrollmentResult = {status: 'enrolled' | 'rotated' | 'already-enrolled' | 'unsupported' | 'needs-step-up' | 'failed'; reason?: string};

let inFlight: Promise<EnrollmentResult> | null = null;

export function enrollDeviceKey(options: {rotate?: boolean} = {}): Promise<EnrollmentResult> {
  if (inFlight) return inFlight;
  inFlight = run(options).finally(() => { inFlight = null; });
  return inFlight;
}

async function run({rotate = false}: {rotate?: boolean}): Promise<EnrollmentResult> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return {status: 'unsupported', reason: 'Hardware attestation is only available on Android and iOS.'};
  if (Platform.OS === 'ios' && !(await deviceAttest.isSupported())) return {status: 'unsupported', reason: 'App Attest is not supported on this device (simulators are not supported).'};
  const deviceId = await thisDeviceId();
  if (!deviceId) return {status: 'failed', reason: 'This phone is not registered yet.'};
  if (!rotate && (await enrolledKeyId(deviceId))) return {status: 'already-enrolled'};
  try {
    const {challenge} = await apiRequest<{challenge: string}>('/device-agent/attestation/challenge', {method: 'POST', body: {deviceId}});
    if (Platform.OS === 'ios') {
      const keyId = await deviceAttest.generateKey();
      const attestation = await deviceAttest.attestKey(keyId, challenge);
      const result = await apiRequest<{keyId: string; status: 'enrolled' | 'rotated'}>('/device-agent/attestation/enroll', {
        method: 'POST',
        body: {platform: 'ios', deviceId, challenge, evidence: JSON.stringify({keyId, attestation})},
      });
      await rememberEnrolledKey(deviceId, result.keyId, keyId);
      return {status: result.status};
    }
    const key = await deviceControl.generateAttestedKey(keyAlias(deviceId), challenge);
    const result = await apiRequest<{keyId: string; status: 'enrolled' | 'rotated'}>('/device-agent/attestation/enroll', {
      method: 'POST',
      body: {platform: 'android', deviceId, challenge, publicKeyPem: key.publicKeyPem, evidence: JSON.stringify({chain: key.chain})},
    });
    await rememberEnrolledKey(deviceId, result.keyId);
    return {status: result.status};
  } catch (error) {
    // A rejected or unfinished enrollment leaves no local key behind. If this was a rotation, the previous key was already replaced
    // in the keystore, so the owner must revoke the device key from a signed-in session and enroll again.
    await forgetEnrolledKey(deviceId);
    const message = error instanceof Error ? error.message : 'Enrollment failed.';
    // The server says why in `code`; the friendly message alone ("You do not have permission...") hides that a two-step check is simply needed.
    const stepUpCode = error instanceof ApiError && ['STEP_UP_REQUIRED', 'MFA_STEP_UP_REQUIRED'].includes(String(error.code));
    return {status: stepUpCode || /step.?up|reauth/i.test(message) ? 'needs-step-up' : 'failed', reason: message};
  }
}

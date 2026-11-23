import {Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';
import {enrolledKeyId, forgetEnrolledKey, keyAlias, rememberEnrolledKey, thisDeviceId} from '../security/deviceKey';
import {apiRequest} from './api';

/**
 * Enrolls this phone's hardware-attested signing key with the server. The server issues a single-use challenge, Android
 * generates a non-exportable key bound to that challenge, and the server verifies the platform attestation chain before it
 * will accept signed requests from this device. Needs a recent owner step-up (the server answers STEP_UP_REQUIRED otherwise).
 */
export type EnrollmentResult = {status: 'enrolled' | 'rotated' | 'already-enrolled' | 'unsupported' | 'needs-step-up' | 'failed'; reason?: string};

let inFlight: Promise<EnrollmentResult> | null = null;

export function enrollDeviceKey(options: {rotate?: boolean} = {}): Promise<EnrollmentResult> {
  if (inFlight) return inFlight;
  inFlight = run(options).finally(() => { inFlight = null; });
  return inFlight;
}

async function run({rotate = false}: {rotate?: boolean}): Promise<EnrollmentResult> {
  if (Platform.OS !== 'android') return {status: 'unsupported', reason: 'Hardware attestation is only implemented for Android in this version.'};
  const deviceId = await thisDeviceId();
  if (!deviceId) return {status: 'failed', reason: 'This phone is not registered yet.'};
  if (!rotate && (await enrolledKeyId(deviceId))) return {status: 'already-enrolled'};
  try {
    const {challenge} = await apiRequest<{challenge: string}>('/device-agent/attestation/challenge', {method: 'POST', body: {deviceId}});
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
    return {status: /step.?up|reauth|403/i.test(message) ? 'needs-step-up' : 'failed', reason: message};
  }
}

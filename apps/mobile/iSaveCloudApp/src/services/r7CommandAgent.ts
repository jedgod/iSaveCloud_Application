import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import {Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';
import {enqueueJob} from '../offline/syncQueue';
import {enrolledKeyId, thisDeviceId} from '../security/deviceKey';
import {apiRequest} from './api';

/**
 * R7 command queue, device side. Only an enrolled phone (hardware-attested key) can use it: every call is signed by
 * deviceKey (see api.ts) and the server rejects anything unsigned. The phone pulls leased commands, runs them, and returns a
 * receipt. The receipt says what the app did; it is not proof the operating system carried the action out.
 */
type R7Action = 'REQUEST_LOCATION' | 'ENABLE_LOST_MODE' | 'STOP_LOST_MODE' | 'LOCK_DEVICE';
type R7Command = {id: string; action: R7Action; payload?: {message?: string; callbackNumber?: string}; expiresAt?: string};
type Outcome = {outcome: 'executed' | 'failed'; resultCode: string; evidence?: Record<string, unknown>};

const inFlight = new Set<string>();

export async function executeR7Command(command: R7Command): Promise<Outcome> {
  try {
    if (command.action === 'LOCK_DEVICE') {
      if (Platform.OS !== 'android') return {outcome: 'failed', resultCode: 'UNSUPPORTED_PLATFORM'};
      const capabilities = await deviceControl.capabilities();
      if (!capabilities.canForceLock) return {outcome: 'failed', resultCode: 'ADMIN_REQUIRED'};
      await deviceControl.lock();
      const evidence = await deviceControl.lockEvidence();
      return {outcome: 'executed', resultCode: evidence.deviceLockedAfter ? 'LOCKED' : 'LOCK_NOT_CONFIRMED', evidence};
    }
    if (command.action === 'ENABLE_LOST_MODE') {
      if (Platform.OS !== 'android') return {outcome: 'failed', resultCode: 'UNSUPPORTED_PLATFORM'};
      const capabilities = await deviceControl.capabilities();
      if (!capabilities.canEnableLockTask) return {outcome: 'failed', resultCode: 'DEVICE_OWNER_REQUIRED'};
      await deviceControl.enableLostMode(command.payload?.message || 'This device has been reported lost.', command.payload?.callbackNumber || undefined);
      return {outcome: 'executed', resultCode: 'LOST_MODE_ON'};
    }
    if (command.action === 'STOP_LOST_MODE') {
      if (Platform.OS !== 'android') return {outcome: 'failed', resultCode: 'UNSUPPORTED_PLATFORM'};
      await deviceControl.disableLostMode();
      return {outcome: 'executed', resultCode: 'LOST_MODE_OFF'};
    }
    if (command.action === 'REQUEST_LOCATION') {
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== 'granted') return {outcome: 'failed', resultCode: 'LOCATION_PERMISSION_DENIED'};
      const fix = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced});
      await enqueueJob('location-upload', {
        deviceId: (await thisDeviceId()) || undefined,
        latitude: fix.coords.latitude,
        longitude: fix.coords.longitude,
        accuracy: fix.coords.accuracy,
        capturedAt: new Date(fix.timestamp).toISOString(),
        networkType: 'REMOTE_REQUEST',
      });
      return {outcome: 'executed', resultCode: 'LOCATION_QUEUED'};
    }
    return {outcome: 'failed', resultCode: 'UNSUPPORTED_ACTION'};
  } catch {
    return {outcome: 'failed', resultCode: 'EXECUTION_ERROR'};
  }
}

async function handle(command: R7Command) {
  if (inFlight.has(command.id)) return;
  inFlight.add(command.id);
  try {
    const result = await executeR7Command(command);
    const executedAt = new Date().toISOString();
    // Fixed field order so the hash is reproducible from the receipt contents.
    const receipt = JSON.stringify({commandId: command.id, action: command.action, outcome: result.outcome, resultCode: result.resultCode, executedAt});
    const receiptHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, receipt, {encoding: Crypto.CryptoEncoding.HEX});
    await apiRequest(`/r7/agent/commands/${encodeURIComponent(command.id)}/ack`, {method: 'POST', body: {receiptHash, outcome: result.outcome, resultCode: result.resultCode}});
    if (command.action === 'LOCK_DEVICE' && result.evidence) {
      await apiRequest(`/r7/agent/commands/${encodeURIComponent(command.id)}/result`, {method: 'POST', body: {evidence: result.evidence}});
    }
  } catch {
    // The lease expires and the command is offered again, or it expires on the server; nothing is silently marked done.
  } finally {
    inFlight.delete(command.id);
  }
}

/** Pulls and runs queued R7 commands. Does nothing until this phone has an enrolled key. */
export async function pollR7CommandsOnce(): Promise<number> {
  const deviceId = await thisDeviceId();
  if (!deviceId || !(await enrolledKeyId(deviceId))) return 0;
  const {commands} = await apiRequest<{commands: R7Command[]}>('/r7/agent/commands/pull', {method: 'POST'});
  for (const command of commands ?? []) await handle(command);
  return commands?.length ?? 0;
}

/** Self-reported signals only (the server ignores anything a device is not allowed to assert and never lets a report lower the score). */
export async function reportRiskSignals(signals: {rootReported?: boolean; simChanged?: boolean; unusualLocation?: boolean}) {
  const deviceId = await thisDeviceId();
  if (!deviceId || !(await enrolledKeyId(deviceId))) return;
  await apiRequest('/r7/agent/risk-events', {method: 'POST', body: {signals}}).catch(() => undefined);
}

import {deviceRequest} from '@/features/devices/services/device-api-client';

// A copy of features/devices/services/device-command.api.ts from branch feature/unified-device-command-authorization (not merged yet), plus the pieces the
// Protection Center needs: an optional payload, plain-language errors, and a Backup fallback. Delete this file and use that one once it is merged.

/**
 * Every desktop remote action goes through the same route the phone uses, POST /devices/:id/commands, so the server applies one set of rules (ownership,
 * verified device, two-step check where required, audit trail) no matter which screen the action came from. A fresh Idempotency-Key per click means a double
 * click is one request. The answer means "requested", never "done": the device reports back when it has acted.
 */
export type DeviceCommandType = 'LOCATE_DEVICE' | 'REMOTE_LOCK' | 'LOST_MODE' | 'PLAY_ALARM' | 'BACKUP_DEVICE';

function newKey(commandType: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `web-${commandType.toLowerCase()}-${random}`; // the server wants 16-128 characters
}

export async function sendDeviceCommand<T = unknown>(deviceId: string, commandType: DeviceCommandType, reason: string, payload?: Record<string, string>): Promise<T> {
  const id = encodeURIComponent(deviceId);
  try {
    return await deviceRequest<T>(`/devices/${id}/commands`, {
      method: 'POST',
      headers: {'Idempotency-Key': newKey(commandType)},
      body: JSON.stringify({commandType, reason, ...(payload && Object.keys(payload).length ? {payload} : {})}),
    });
  } catch (error) {
    // Until the shared command route also accepts Backup (that change is on the unmerged branch), the existing backup route does the same job.
    if (commandType === 'BACKUP_DEVICE' && /unsupported secure command/i.test(error instanceof Error ? error.message : String(error))) {
      return deviceRequest<T>(`/devices/${id}/backup-now`, {method: 'POST', body: '{}'});
    }
    throw error;
  }
}

const EXPLAIN: Record<string, string> = {
  OWNER_REQUIRED: 'This device is not enrolled yet. Open iSaveCloud on the device and run Enrollment first.',
  ATTESTATION_REQUIRED: 'This device has not proved its hardware key yet. Open iSaveCloud on the device and run Enrollment.',
  ATTESTATION_STALE: 'This device has not checked in recently. Open iSaveCloud on it, then try again.',
  MFA_STEP_UP_REQUIRED: 'Confirm your two-step code, then try again.',
  MFA_ENROLLMENT_REQUIRED: 'Turn on two-step verification in Settings first.',
  STEP_UP_REQUIRED: 'Confirm your password, then try again.',
  SAME_DEVICE_RESTRICTED: 'You cannot lock or put into Lost Mode the device you are using. Do it from another device.',
  COMMAND_BLOCKED_SAME_DEVICE: 'You cannot lock or put into Lost Mode the device you are using. Do it from another device.',
  OWNERSHIP_DISPUTED: 'An ownership dispute is open for this device, so remote actions are paused.',
  HIGH_RISK_REVIEW: 'This device is under security review, so this action is paused.',
  ACCOUNT_RESTRICTED: 'Your account is restricted, so remote actions are paused.',
  COMMAND_DELIVERY_UNAVAILABLE: 'This action is not available yet.',
  QUEUE_FULL: 'Too many requests are already waiting for this device. Try again in a few minutes.',
  IDEMPOTENCY_CONFLICT: 'That request was already sent with different details.',
};

/** A sentence a person can act on, from whatever the server or network said. */
export function describeCommandError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.code && EXPLAIN[parsed.code]) return EXPLAIN[parsed.code] as string;
    if (typeof parsed?.error === 'string' && EXPLAIN[parsed.error]) return EXPLAIN[parsed.error] as string;
    return parsed?.message || parsed?.error || raw;
  } catch {
    return raw;
  }
}

import {deviceRequest} from '@/features/devices/services/device-api-client';

// A copy of features/devices/services/device-command.api.ts from branch feature/unified-device-command-authorization (not merged yet). Delete this file and import that one once it is.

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

export function sendDeviceCommand<T = unknown>(deviceId: string, commandType: DeviceCommandType, reason: string): Promise<T> {
  return deviceRequest<T>(`/devices/${encodeURIComponent(deviceId)}/commands`, {
    method: 'POST',
    headers: {'Idempotency-Key': newKey(commandType)},
    body: JSON.stringify({commandType, reason}),
  });
}

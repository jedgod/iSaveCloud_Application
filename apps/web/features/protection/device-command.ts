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

/** Resolve the tenant-scoped MDM identity and submit the platform-neutral DeviceLock action. */
export async function sendTenantLockCommand(legacyDeviceId: string): Promise<{id:string;status:string;expiresAt:string}> {
  const lookup = await fetch(`/api/mdm/devices?legacyDeviceId=${encodeURIComponent(legacyDeviceId)}`, {credentials:'same-origin', cache:'no-store'});
  const lookupBody = await lookup.json().catch(() => ({}));
  if (!lookup.ok) throw new Error(lookupBody.message || lookupBody.error || 'Unable to check this device’s MDM enrollment.');
  const managed = (lookupBody.devices ?? []).find((row: {legacyDeviceId?:string}) => row.legacyDeviceId === legacyDeviceId);
  if (!managed) throw new Error('This device is not enrolled in the tenant MDM command center. Enroll it as Android fully managed or Apple supervised first.');
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const response = await fetch('/api/mdm/commands', {method:'POST', credentials:'same-origin', headers:{'content-type':'application/json','idempotency-key':`protection-device-lock-${random}`}, body:JSON.stringify({deviceId:managed.id,type:'DeviceLock'})});
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || body.code || 'The MDM command was refused. Check enrollment, tenant access, and step-up verification.');
  return body;
}

/** The owner's live view of one R7 command (GET /r7/commands/:id). Only execution_confirmed means the server verified the device's signed evidence. */
export type RemoteCommandState =
  | 'queued' | 'delivery_pending' | 'delivered' | 'acknowledged' | 'executing' | 'execution_confirmed' | 'failed' | 'expired' | 'cancelled';
export type RemoteCommandStatus = {
  id: string;
  action: string;
  state: RemoteCommandState;
  createdAt: string;
  expiresAt: string;
  deliveredAt?: string;
  acknowledgedAt?: string;
  verifiedAt?: string;
  failureCode?: string;
  evidenceReasons?: string[];
  wakeUp?: {state: string; attempts: number; code?: string; sentAt?: string};
};
export const FINAL_COMMAND_STATES: ReadonlySet<RemoteCommandState> = new Set(['execution_confirmed', 'failed', 'expired', 'cancelled']);

export function getRemoteCommandStatus(commandId: string): Promise<RemoteCommandStatus> {
  return deviceRequest<RemoteCommandStatus>(`/r7/commands/${encodeURIComponent(commandId)}`, {cache: 'no-store'});
}

export type RemoteLockRequest =
  | {provider: 'android_device_owner_agent'; commandId: string}
  | {provider: 'tenant_mdm'; commandId: string; status: string};

/**
 * One Lock Now button, two verified paths. The server picks the provider from its own records (never from this client): iSaveCloud's Android agent when it
 * is the device's agent-reported Device Owner, otherwise Tenant MDM. The result is a request, never "locked": follow the status until it is confirmed.
 */
export async function requestRemoteLock(deviceId: string): Promise<RemoteLockRequest> {
  try {
    const out = await sendDeviceCommand<{id: string; provider?: string}>(deviceId, 'REMOTE_LOCK', 'Lock requested from the Protection Center');
    if (out?.provider === 'android_device_owner_agent' && out.id) return {provider: 'android_device_owner_agent', commandId: out.id};
    throw new Error(JSON.stringify({code: 'LOCK_PROVIDER_UNKNOWN'}));
  } catch (error) {
    let code = '';
    try { code = JSON.parse(error instanceof Error ? error.message : String(error))?.code ?? ''; } catch { /* not JSON */ }
    if (code !== 'MDM_COMMAND_REQUIRED') throw error;
    const mdm = await sendTenantLockCommand(deviceId);
    return {provider: 'tenant_mdm', commandId: mdm.id, status: mdm.status};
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
  ACTION_UNSUPPORTED: 'This action is not available for the selected device.',
  DEVICE_NOT_VERIFIED: 'The device must be enrolled and verified before it can receive this command.',
  NOT_FOUND: 'The device is no longer available.',
  IDEMPOTENCY_CONFLICT: 'That request was already sent with different details.',
  DEVICE_OWNER_STATE_UNKNOWN: 'The iSaveCloud agent on this phone has not reported its Device Owner status yet. Open it on the phone, or wait for its next check-in.',
  DEVICE_OWNER_STATE_STALE: 'The phone has not checked in for over a day, so its agent-reported Device Owner status is out of date.',
  DEVICE_OWNER_REQUIRED: 'The iSaveCloud agent reports that it is not this phone’s Device Owner, so it cannot lock it.',
  AGENT_APPLICATION_NOT_APPROVED: 'The agent app on this phone is not an approved iSaveCloud build.',
  CONFLICTING_MANAGEMENT_PROVIDER: 'Another management service controls this device. Use the Tenant MDM command center.',
  LOCK_PROVIDER_UNKNOWN: 'The server did not say how this lock will be carried out. Nothing was confirmed.',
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

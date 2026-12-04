// Recovery > Device Triggers. One place that knows what each trigger does, which real backend call performs it, and how the server's command history is
// shown in the "Trigger Action Performed" table. Nothing here talks to the device directly: commands are queued by the server and the device acts on them.
import {apiRequest} from '../../services/api';
import {ApiError} from '../../services/api-errors';
import {playDeviceAlarm, requestDeviceBackup, requestDeviceLocation, requestRemoteLock} from '../../services/devices.service';
import {loadDeviceDetails, type DeviceCommandRow} from '../../services/deviceDetails.service';
import {enrollDeviceKey} from '../../services/deviceEnrollment';
import {thisDeviceId} from '../../security/deviceKey';
import {currentBatteryPercent} from '../../services/battery';
import * as Location from 'expo-location';

export type TriggerId = 'LOCATE' | 'LOCK' | 'LOST_MODE' | 'STOP_LOST_MODE' | 'PLAY_ALARM' | 'BACKUP' | 'PROTECTION' | 'ENROLLMENT' | 'NOTIFY' | 'CASE' | 'OWNERSHIP' | 'TRANSFER' | 'DETAILS' | 'PHOTOS';
/** Triggers that open a sheet on the phone (the panel owns those) instead of calling the server straight away. */
export const SHEET_TRIGGERS: ReadonlySet<TriggerId> = new Set<TriggerId>(['OWNERSHIP', 'TRANSFER', 'DETAILS', 'PHOTOS']);

export type TriggerDef = {id: TriggerId; label: string; purpose: string; confirm?: string};
/** The order is the order of the "Trigger Action" list. `purpose` is the short description shown in the table's third column. */
export const TRIGGERS: TriggerDef[] = [
  {id: 'LOCATE', label: 'Locate', purpose: 'Locate Phone'},
  {id: 'LOCK', label: 'Lock', purpose: 'Lock Phone', confirm: 'Lock this device remotely?'},
  {id: 'LOST_MODE', label: 'Lost Mode', purpose: 'Lost Mode', confirm: 'Put this device in lost mode?'},
  {id: 'STOP_LOST_MODE', label: 'Stop Lost Mode', purpose: 'Stop Lost Mode', confirm: 'Stop Lost Mode on this device?'},
  {id: 'PLAY_ALARM', label: 'Play Alarm', purpose: 'Sound Alarm', confirm: 'Sound the alarm on this device?'},
  {id: 'BACKUP', label: 'Backup', purpose: 'Data Backup', confirm: 'Start a backup of this device now?'},
  {id: 'NOTIFY', label: 'Notify', purpose: 'Issue Notice', confirm: 'Send an alert e-mail to your trusted contacts about the open case?'},
  {id: 'CASE', label: 'Case', purpose: 'Case lodged'},
  {id: 'PROTECTION', label: 'Protection', purpose: 'Protection'},
  {id: 'ENROLLMENT', label: 'Enrollment', purpose: 'Enrollment'},
  {id: 'OWNERSHIP', label: 'Ownership', purpose: 'Ownership Proof'},
  {id: 'TRANSFER', label: 'Transfer', purpose: 'Device Transfer'},
  {id: 'DETAILS', label: 'Details', purpose: 'Device Details'},
  {id: 'PHOTOS', label: 'Photos', purpose: 'Device Photos'},
];

export type TriggerStatus = 'Performed' | 'In-Queue' | 'Initiated' | 'Failed';
export type TriggerRow = {key: string; type: string; action: TriggerStatus; purpose: string; at: string; detail?: string; fix?: DeviceFix; doneAt?: string};
/** Where a device is, and how we know. */
export type DeviceFix = {latitude: number; longitude: number; accuracy: number | null; at: string; source: 'THIS_PHONE' | 'LAST_REPORTED'};
export type TriggerOutcome = {message: string; local?: TriggerRow; fix?: DeviceFix};
export type CaseInput = {type: 'MISSING' | 'STOLEN'; description: string};

const COMMAND_TRIGGER: Record<string, TriggerId> = {LOCATE_DEVICE: 'LOCATE', REMOTE_LOCK: 'LOCK', LOST_MODE: 'LOST_MODE', LOST_MODE_ACTIVATE: 'LOST_MODE', LOST_MODE_STOP: 'STOP_LOST_MODE', PLAY_ALARM: 'PLAY_ALARM', BACKUP_DEVICE: 'BACKUP'};
const byId = (id: TriggerId) => TRIGGERS.find(item => item.id === id) as TriggerDef;

export function statusOf(command: DeviceCommandRow): TriggerStatus {
  const status = String(command.status || '').toUpperCase();
  if (command.failedAt || /FAIL|REJECT|EXPIRE|CANCEL/.test(status)) return 'Failed';
  if (command.completedAt || /COMPLET|DONE|SUCCE|PERFORM/.test(status)) return 'Performed';
  return 'In-Queue';
}

/** Server command history -> table rows (newest first). */
export function rowsFromCommands(commands: DeviceCommandRow[] | undefined): TriggerRow[] {
  return (commands || []).map(command => {
    const status = statusOf(command);
    const id = COMMAND_TRIGGER[String(command.command || '').toUpperCase()];
    const def = id ? byId(id) : undefined;
    const fallback = String(command.command || 'Command').replace(/_/g, ' ').toLowerCase();
    return {
      key: `cmd-${command.id}`,
      type: def ? def.label : fallback.charAt(0).toUpperCase() + fallback.slice(1),
      action: status,
      purpose: def ? def.purpose : '',
      at: command.issuedAt,
      ...(status === 'Performed' ? {doneAt: command.completedAt || command.acknowledgedAt || command.issuedAt} : {}),
    };
  });
}

export async function loadTriggerHistory(deviceId: string): Promise<TriggerRow[]> {
  return rowsFromCommands((await loadDeviceDetails(deviceId)).commands);
}

/** The words shown for a refusal. OWNER_REQUIRED is also how the server describes a device that is not enrolled, so it is never worded as "you are not the owner". */
const REFUSALS: Record<string, string> = {
  OWNER_REQUIRED: 'This device is not enrolled for remote commands yet, so it cannot be located, locked or put in lost mode. It has to be enrolled and verified first.',
  ATTESTATION_REQUIRED: 'This device has not been verified yet. It has to be enrolled and verified before remote commands work.',
  ATTESTATION_STALE: 'This device has not checked in recently. Open iSaveCloud on it, then try again.',
  SAME_DEVICE_RESTRICTED: 'A phone cannot lock itself. Use another device or the web app.',
  OWNERSHIP_DISPUTED: 'This device has an ownership dispute, so remote commands are paused.',
  HIGH_RISK_REVIEW: 'This device is under a security review, so remote commands are paused.',
  ACCOUNT_RESTRICTED: 'Your account is restricted, so remote commands are not available.',
  MFA_STEP_UP_REQUIRED: 'Verify your two-step code to run this. Turn on two-step verification in More → Settings → Security if it is off.',
  COMMAND_DELIVERY_UNAVAILABLE: 'The alarm is not available yet: alarm delivery has not been certified, so it is switched off for every account.',
  COMMAND_BLOCKED_SAME_DEVICE: 'A phone cannot run this on itself. Use another device or the web app.',
};

/** null when the person simply cancelled the password prompt (that is a choice, not a failure). */
export function explainTriggerError(error: unknown): string | null {
  if (error instanceof Error && /cancelled/i.test(error.message)) return null;
  if (error instanceof ApiError && error.code && REFUSALS[error.code]) return REFUSALS[error.code] as string;
  return error instanceof Error ? error.message : 'Please try again.';
}

/**
 * Display cleanup for the "Trigger Action Performed" table. A result that succeeded leaves the table 10 minutes later (a notice to contacts, 5). Anything still
 * pending (In-Queue) or refused (Failed) stays until it is resolved or the person dismisses it. This only decides what is SHOWN: nothing is deleted, the server keeps
 * its own command history and audit trail.
 */
export const AUTO_CLEAR_MINUTES = 10;
const CLEAR_MINUTES: Record<string, number> = {Notify: 5};
/** When this row stops being shown (epoch ms), or null if it stays until dismissed or resolved. */
export function clearAtMs(row: TriggerRow): number | null {
  if (row.action === 'In-Queue' || row.action === 'Failed') return null;
  const base = new Date(row.doneAt || row.at).getTime();
  return Number.isFinite(base) ? base + (CLEAR_MINUTES[row.type] ?? AUTO_CLEAR_MINUTES) * 60_000 : null;
}

const WHY: Record<string, string> = {
  'Not enrolled': 'This device is not enrolled and verified yet, so the server will not send it remote commands. Enroll it on the device itself first.',
  'Not verified': 'This device has not been verified yet, so remote commands are refused.',
  'Not checked in': 'The device has not checked in recently, so the command could not be trusted to reach it. Open iSaveCloud on it and try again.',
  'Same device': 'A phone cannot run this command on itself. Use another device or the web app.',
  'Disputed': 'This device has an ownership dispute, so remote commands are paused.',
  'Under review': 'This device is under a security review, so remote commands are paused.',
  'Restricted': 'Your account is restricted, so this was refused.',
  'Needs 2-step': 'Two-step verification is required for this action. Turn it on in More > Settings > Security.',
  'Sign-in needed': 'A recent sign-in is needed for this action.',
  'Not certified': 'Alarm delivery has not been certified, so the alarm is switched off for every account.',
  'Not allowed': 'The server did not allow this action for this device.',
  'Network error': 'The request did not reach the server. Check the connection and try again.',
};

/** What an entry in the "Trigger Action Performed" table means, in plain words (shown when the "+" is opened). */
export function explainRow(row: TriggerRow): string {
  if (row.detail) return row.detail;
  if (row.action === 'Failed') {
    const why = WHY[row.purpose] || 'The request was refused. Nothing was changed on the device.';
    return `${row.type} was not carried out. ${why}`;
  }
  const queued = row.action === 'In-Queue' ? ' It is waiting for the device to pick it up the next time it checks in.' : '';
  switch (row.type) {
    case 'Locate': return `A location request was sent to the device.${queued || ' The device reports its position when it next checks in.'}`;
    case 'Lock': return `A remote lock was requested for the device.${queued || ' It locks when the device picks the command up.'}`;
    case 'Lost Mode': return `Lost mode was requested for the device.${queued || ' Tracking and protection start when the device picks the command up.'}`;
    case 'Stop Lost Mode': return `A Lost Mode stop was requested.${queued || ' The device reported that Lost Mode has stopped.'}`;
    case 'Play Alarm': return `An alarm was requested on the device.${queued}`;
    case 'Backup': return `An encrypted backup of the device was requested. You can download it to a registered device any time from your backups.${queued}`;
    case 'Notify': return 'Your trusted contacts were notified by e-mail about the open recovery case.';
    case 'Case': return 'A missing or stolen report was lodged for this device. It is now treated as missing, a recovery case is open, and the device cannot be transferred while the case is open.';
    case 'Protection': return 'Security settings were opened so you can review how this device and your account are protected.';
    case 'Enrollment': return 'This device was enrolled, so the server can verify it and send it remote commands.';
    case 'Ownership': return 'The ownership sheet was opened. It shows how well this device is documented and can create a proof code to show a buyer or the police.';
    case 'Transfer': return 'The transfer sheet was opened. A transfer only completes after the recipient accepts and enrolls the device themselves, and it needs two-step verification.';
    case 'Details': return 'The device details were opened: status, trust, model, secure ID, rename, activity log, commands and settings.';
    case 'Photos': return 'The photos sheet was opened. A photo you add is stored without its location and camera details and stays with this device until you delete it. It is never shown to another account.';
    default: return `${row.type}: ${row.action}.`;
  }
}

const fmt = (value: number) => value.toFixed(5);
const describeFix = (fix: DeviceFix) => `${fmt(fix.latitude)}, ${fmt(fix.longitude)}${fix.accuracy != null ? ` (within about ${Math.round(fix.accuracy)} m)` : ''}`;

/**
 * Locate, every time it is pressed. This phone: read its GPS now and report it to the server. Another device: ask it to report (the server queues the request and
 * may refuse it, e.g. when the device is not enrolled) and show the latest position the server has, with its age. Nothing is cached between presses.
 */
async function locate(run: Run): Promise<TriggerOutcome> {
  const {token, deviceId} = run;
  const here = await thisDeviceId().catch(() => '');
  const thisPhone = run.isThisPhone === true || (Boolean(here) && here === deviceId);
  let commandError: unknown = null;
  let queued = false;

  if (thisPhone) {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status === 'granted') {
        const position = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced});
        const fix: DeviceFix = {latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy ?? null, at: new Date(position.timestamp || Date.now()).toISOString(), source: 'THIS_PHONE'};
        await apiRequest('/mobile/location/heartbeat', {method: 'POST', token, body: {deviceId, latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy ?? undefined, battery: await currentBatteryPercent()}}).catch(() => undefined);
        return {message: 'Located this phone just now.', fix, local: makeRow('LOCATE', 'Performed', 'Located now', `This phone was located just now at ${describeFix(fix)}. The position was reported to your account.`, fix)};
      }
      commandError = new Error('Location permission is off for iSaveCloud. Turn it on in the phone settings to locate this phone.');
    } catch (error) {
      commandError = error;
    }
  } else {
    try {
      await run.runWithStepUp(() => requestDeviceLocation(token, deviceId));
      queued = true;
    } catch (error) {
      commandError = error;
    }
  }

  const last = await apiRequest<{lat?: number | string; lng?: number | string; accuracy?: number | string | null; recordedAt?: string} | null>(`/devices/${encodeURIComponent(deviceId)}/location`, {token}).catch(() => null);
  const latitude = last ? Number(last.lat) : NaN;
  const longitude = last ? Number(last.lng) : NaN;
  if (last && Number.isFinite(latitude) && Number.isFinite(longitude)) {
    const fix: DeviceFix = {latitude, longitude, accuracy: last.accuracy == null ? null : Number(last.accuracy), at: last.recordedAt || new Date().toISOString(), source: 'LAST_REPORTED'};
    if (queued) return {message: 'Asked the device to report its location. This is the latest position it reported.', fix, local: makeRow('LOCATE', 'In-Queue', 'Locate Phone', `The device was asked to report its location; it answers when it next checks in. Until then this is the latest position it reported, ${describeFix(fix)}, from ${new Date(fix.at).toLocaleString()}.`, fix)};
    const why = commandError ? ` The device could not be asked to report now (${explainTriggerError(commandError) ?? 'cancelled'}).` : '';
    return {message: `Showing the latest position the device reported.${why}`, fix, local: makeRow('LOCATE', 'Performed', 'Last reported', `Showed the latest position this device reported, ${describeFix(fix)}, from ${new Date(fix.at).toLocaleString()}.${why}`, fix)};
  }
  if (commandError) throw commandError;
  if (queued) return {message: 'Asked the device to report its location. It has not reported a position yet; it will appear here when it does.'};
  throw new Error('No location has been reported for this device yet.');
}

/** Files a row that has left the Device Triggers table into More > Activity Log. Safe to repeat: the server ignores a clientKey it already has. */
export async function archiveToActivityLog(token: string, deviceId: string, deviceName: string, row: TriggerRow): Promise<void> {
  const state = row.action === 'Failed' ? 'was not carried out' : row.action === 'In-Queue' ? 'was queued' : row.action === 'Initiated' ? 'was started' : 'was performed';
  await apiRequest('/mobile/activity', {
    method: 'POST',
    token,
    body: {
      title: `${row.type} ${state} · ${deviceName}`.slice(0, 120),
      description: `Cleared from Device Triggers. ${explainRow(row)}`.slice(0, 1000),
      severity: row.action === 'Failed' ? 'warning' : 'info',
      clientKey: `trigger:${deviceId}:${row.key}`,
      trigger: {type: row.type, action: row.action, purpose: row.purpose, device: deviceName},
      occurredAt: row.doneAt || row.at,
    },
  });
}

type Run = {
  token: string;
  deviceId: string;
  deviceName: string;
  trigger: TriggerId;
  activeCaseId?: string | null;
  activeCaseDeviceId?: string | null;
  supportsLostMode?: boolean;
  caseInput?: CaseInput;
  runWithStepUp: <T>(action: () => Promise<T>) => Promise<T>;
  openProtection: () => void;
  isThisPhone?: boolean;
};

/** A row for the table. `purpose` defaults to the trigger's description; a refused attempt passes the short reason instead. */
export const makeRow = (trigger: TriggerId, action: TriggerStatus, purpose?: string, detail?: string, fix?: DeviceFix): TriggerRow => ({key: `local-${trigger}-${Date.now()}-${Math.floor(Math.random() * 1000)}`, type: byId(trigger).label, action, purpose: purpose ?? byId(trigger).purpose, at: new Date().toISOString(), ...(action === 'Performed' || action === 'Initiated' ? {doneAt: new Date().toISOString()} : {}), ...(detail ? {detail} : {}), ...(fix ? {fix} : {})});
const localRow = makeRow;

const SHORT: Record<string, string> = {
  OWNER_REQUIRED: 'Not enrolled', ATTESTATION_REQUIRED: 'Not verified', ATTESTATION_STALE: 'Not checked in', SAME_DEVICE_RESTRICTED: 'Same device',
  OWNERSHIP_DISPUTED: 'Disputed', HIGH_RISK_REVIEW: 'Under review', ACCOUNT_RESTRICTED: 'Restricted', MFA_STEP_UP_REQUIRED: 'Needs 2-step',
  MFA_ENROLLMENT_REQUIRED: 'Needs 2-step', STEP_UP_REQUIRED: 'Sign-in needed', COMMAND_DELIVERY_UNAVAILABLE: 'Not certified', COMMAND_BLOCKED_SAME_DEVICE: 'Same device',
};
/** A few words for the table's third column when an attempt is refused. */
export function shortReason(error: unknown): string {
  if (error instanceof ApiError && error.code && SHORT[error.code]) return SHORT[error.code] as string;
  if (error instanceof ApiError && error.status === 403) return 'Not allowed';
  if (error instanceof ApiError && error.status === 0) return 'Network error';
  return 'Refused';
}

/** Performs one trigger. Throws on refusal (use explainTriggerError); returns a message and, for actions that are not server commands, a row for this session's table. */
export async function runTrigger(run: Run): Promise<TriggerOutcome> {
  const {token, deviceId, trigger} = run;
  switch (trigger) {
    case 'LOCATE': return locate(run);
    case 'LOCK': await run.runWithStepUp(() => requestRemoteLock(token, deviceId)); return {message: 'Lock requested. It runs when the device next checks in.'};
    case 'LOST_MODE': {
      if (!run.activeCaseId) throw new Error('Open a missing or stolen case for this device before starting Lost Mode.');
      if (run.activeCaseDeviceId && run.activeCaseDeviceId !== deviceId) throw new Error('Select the device listed on the open recovery case before starting Lost Mode.');
      if (!run.supportsLostMode) throw new Error('Lost Mode requires an Android device with verified Device Owner enrollment. Open iSaveCloud on that phone and complete managed enrollment first.');
      await run.runWithStepUp(() => apiRequest(`/recovery/cases/${encodeURIComponent(run.activeCaseId as string)}/lost-mode`, {method: 'POST', token, body: {}}));
      return {message: 'Lost Mode is queued. It becomes active after the device confirms it.'};
    }
    case 'STOP_LOST_MODE': {
      if (!run.activeCaseId) throw new Error('There is no open recovery case for this device.');
      if (run.activeCaseDeviceId && run.activeCaseDeviceId !== deviceId) throw new Error('Select the device listed on the open recovery case before stopping Lost Mode.');
      await run.runWithStepUp(() => apiRequest(`/recovery/cases/${encodeURIComponent(run.activeCaseId as string)}/lost-mode/stop`, {method: 'POST', token, body: {reason: 'Owner requested Lost Mode stop from the mobile app.'}}));
      return {message: 'Lost Mode stop is queued. The device remains protected until it confirms the stop.'};
    }
    case 'PLAY_ALARM': await run.runWithStepUp(() => playDeviceAlarm(token, deviceId)); return {message: 'Alarm requested.'};
    case 'BACKUP': await run.runWithStepUp(() => requestDeviceBackup(token, deviceId)); return {message: 'Backup requested.'};
    case 'PROTECTION':
      run.openProtection();
      return {message: 'Opening Security settings.', local: localRow('PROTECTION', 'Initiated')};
    case 'NOTIFY': {
      if (!run.activeCaseId) throw new Error('There is no open case to notify your trusted contacts about. Lodge a case first.');
      await run.runWithStepUp(() => apiRequest(`/recovery/cases/${encodeURIComponent(run.activeCaseId as string)}/notify-trusted-contacts`, {method: 'POST', token, body: {channel: 'EMAIL'}}));
      return {message: 'Your trusted contacts were notified by e-mail.', local: localRow('NOTIFY', 'Performed')};
    }
    case 'CASE': {
      const input = run.caseInput;
      if (!input || input.description.trim().length < 5) throw new Error('Say what happened (at least a few words).');
      await run.runWithStepUp(() => apiRequest('/recovery/report', {method: 'POST', token, body: {deviceId, type: input.type, description: input.description.trim()}}));
      return {message: 'Case lodged. The device is now treated as missing.', local: localRow('CASE', 'Initiated')};
    }
    case 'ENROLLMENT': {
      const here = await thisDeviceId().catch(() => '');
      if (!here || here !== deviceId) throw new Error('Enrollment is done on the device itself. Open iSaveCloud on that device and run it there.');
      const outcome = await run.runWithStepUp(async () => {
        const result = await enrollDeviceKey({rotate: false});
        if (result.status === 'needs-step-up') throw new ApiError('Verify your two-step code to continue.', 403, 'MFA_STEP_UP_REQUIRED');
        return result;
      });
      if (outcome.status === 'enrolled' || outcome.status === 'rotated' || outcome.status === 'already-enrolled') return {message: outcome.status === 'already-enrolled' ? 'This device is already enrolled.' : 'This device is enrolled.', local: localRow('ENROLLMENT', 'Performed')};
      throw new Error(outcome.reason || 'The device could not be enrolled. It must be unlocked, online and on your account.');
    }
    case 'OWNERSHIP':
    case 'TRANSFER':
    case 'DETAILS':
    case 'PHOTOS':
      return {message: ''}; // these open a sheet; the panel handles them
  }
}

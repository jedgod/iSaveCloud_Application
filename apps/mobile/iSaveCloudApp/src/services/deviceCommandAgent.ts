import {AppState, Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';
import {apiRequest} from './api';
import {resolveCurrentDeviceId} from './currentDeviceIdentity';
import {enrollDeviceKey} from './deviceEnrollment';
import {pollFormatPoliciesOnce} from './formatPolicyAgent';
import {pollR7CommandsOnce, reportRiskSignals} from './r7CommandAgent';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import * as Location from 'expo-location';
import {currentBatteryPercent} from './battery';
import {getOfflineDeviceId} from '../offline/syncQueue';
import {BackupRefusal, NothingToBackUp, runFolderBackup} from '../features/backup/remoteBackup';

/**
 * The phone's command agent. While the app is signed in it pulls the commands queued for THIS device, runs the ones it can,
 * and reports honest progress back:
 *   SECURITY_SCAN       -> on-device integrity / risky-app review (Android), reported via /device-agent/security-scan-status
 *   LOST_MODE_ACTIVATE  -> shows the lost-mode screen (needs Device Owner), reported via /device-agent/lost-mode-status
 *   LOST_MODE_STOP      -> leaves lost mode (unlocks), reported via /device-agent/lost-mode-status
 * A command the device cannot carry out is reported FAILED with the reason, never silently left pending.
 */
type AgentCommand = {id: string; command: string; status: string; payload?: Record<string, unknown>};
type Outcome = {ok: true; result?: Record<string, unknown>} | {ok: false; reason: string};

const POLL_MS = 15_000;
const HEARTBEAT_MS = 5 * 60_000;
const HEARTBEAT_RETRY_MS = 60_000;
const inFlight = new Set<string>();

const reportPath = (command: string) => command === 'SECURITY_SCAN' ? '/device-agent/security-scan-status' : command === 'BACKUP_NOW' ? '/device-agent/backup-status' : command === 'LOCATE_DEVICE' ? '/device-agent/location-status' : '/device-agent/lost-mode-status';
const report = (command: AgentCommand, status: 'ACKNOWLEDGED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'NO_CHANGES', extra: Record<string, unknown> = {}) =>
  apiRequest(reportPath(command.command), {method: 'POST', body: {commandId: command.id, status, ...extra}});

/** Wi-Fi-only and charging-only conditions of a scheduled backup. An unknown network or battery state does not count as satisfied: a condition the phone cannot confirm is not assumed. */
async function scheduleConditionsMet(parameters: Record<string, unknown>): Promise<boolean> {
  try {
    if (parameters.wifiOnly === true) {
      const network = await Network.getNetworkStateAsync();
      if (!network.isConnected || (network.type !== Network.NetworkStateType.WIFI && network.type !== Network.NetworkStateType.ETHERNET)) return false;
    }
    if (parameters.chargingOnly === true) {
      const state = await Battery.getBatteryStateAsync();
      if (state !== Battery.BatteryState.CHARGING && state !== Battery.BatteryState.FULL) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * BACKUP_NOW: the desktop asked this phone to back up. It backs up the folders the owner chose, encrypted on the phone, into the queued backup the command names; the server completes
 * the backup when the upload commits (so COMPLETED is never reported from here). A refusal (no folders chosen, low battery, no storage) or an error is reported FAILED with the reason.
 * It runs in the background of the agent so a long backup never blocks lost-mode or scan commands.
 */
async function handleBackup(command: AgentCommand) {
  if (inFlight.has(command.id)) return;
  inFlight.add(command.id);
  try {
    const parameters = ((command.payload as {parameters?: Record<string, unknown>} | undefined)?.parameters) ?? {};
    const scheduled = parameters.source === 'SCHEDULE';
    // A scheduled run waits for the conditions the owner set (Wi-Fi, charging). It is left unacknowledged, so the next poll offers it again, until the command's catch-up window closes.
    if (scheduled && !(await scheduleConditionsMet(parameters))) return;
    const backupId = typeof parameters.backupId === 'string' ? parameters.backupId : undefined;
    const deviceId = await getOfflineDeviceId();
    if (!backupId || !deviceId) {
      await report(command, 'FAILED', {reason: 'The backup request is incomplete.'}).catch(() => undefined);
      return;
    }
    await report(command, 'ACKNOWLEDGED');
    let lastReport = 0;
    try {
      await runFolderBackup({
        deviceId,
        backupId,
        backupType: typeof parameters.backupType === 'string' ? parameters.backupType : 'FULL',
        minBattery: scheduled && typeof parameters.minimumBatteryPercent === 'number' ? parameters.minimumBatteryPercent : undefined,
        onProgress: percent => {
          if (Date.now() - lastReport < 8000) return;
          lastReport = Date.now();
          void report(command, 'RUNNING', {progress: percent}).catch(() => undefined);
        },
      });
    } catch (error) {
      if (scheduled && error instanceof NothingToBackUp) { await report(command, 'NO_CHANGES').catch(() => undefined); return; }
      const reason = error instanceof BackupRefusal ? error.message : error instanceof Error ? error.message.slice(0, 280) : 'The backup failed on the phone.';
      await report(command, 'FAILED', {reason}).catch(() => undefined);
    }
  } finally {
    inFlight.delete(command.id);
  }
}

export async function executeAgentCommand(command: AgentCommand): Promise<Outcome> {
  try {
    if (command.command === 'LOCATE_DEVICE') {
      if (Platform.OS !== 'android' && Platform.OS !== 'ios') return {ok: false, reason: 'Location reporting is only available on this phone.'};
      let permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== 'granted' && permission.canAskAgain) permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') return {ok: false, reason: 'Allow iSaveCloud to access location on the phone, then request its location again.'};

      const position = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced});
      const [battery, network] = await Promise.all([
        currentBatteryPercent().catch(() => undefined),
        Network.getNetworkStateAsync().catch(() => null),
      ]);
      const deviceId = await resolveCurrentDeviceId();
      if (!deviceId) return {ok: false, reason: 'This app installation is not linked to a registered device.'};
      await apiRequest('/device-agent/location-heartbeat', {
        method: 'POST',
        body: {
          deviceId,
          commandId: command.id,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy ?? undefined,
          battery,
          networkType: network?.type ? String(network.type) : undefined,
          recordedAt: new Date(position.timestamp || Date.now()).toISOString(),
        },
      });
      return {ok: true, result: {locationReported: true}};
    }
    if (command.command === 'SECURITY_SCAN') {
      if (Platform.OS !== 'android') return {ok: false, reason: 'Device scanning is only available on Android in this version.'};
      const mode = typeof command.payload?.scanMode === 'string' ? command.payload.scanMode : 'FULL';
      return {ok: true, result: {evidence: await deviceControl.runSecurityScan(mode)}};
    }
    if (command.command === 'LOST_MODE_ACTIVATE') {
      const capabilities = await deviceControl.capabilities();
      if (!capabilities.canEnableLockTask) return {ok: false, reason: 'Lost Mode needs Device Owner enrollment on this phone.'};
      const message = typeof command.payload?.ownerMessage === 'string' && command.payload.ownerMessage ? command.payload.ownerMessage : 'This device has been reported lost.';
      const callback = typeof command.payload?.callbackNumber === 'string' && command.payload.callbackNumber ? command.payload.callbackNumber : undefined;
      await deviceControl.enableLostMode(message, callback);
      return {ok: true, result: {lostModeUiLaunched: true}};
    }
    if (command.command === 'LOST_MODE_STOP') {
      await deviceControl.disableLostMode();
      return {ok: true, result: {lostModeDisabled: true}};
    }
    return {ok: false, reason: 'This command is not supported by this app version.'};
  } catch (error) {
    return {ok: false, reason: error instanceof Error ? error.message.slice(0, 280) : 'The command failed on the device.'};
  }
}

async function handle(command: AgentCommand) {
  if (inFlight.has(command.id)) return;
  inFlight.add(command.id);
  try {
    const locationDeviceId = command.command === 'LOCATE_DEVICE' ? await resolveCurrentDeviceId() : '';
    const locationStatusFields = locationDeviceId ? {deviceId: locationDeviceId} : {};
    await report(command, 'ACKNOWLEDGED', locationStatusFields);
    await report(command, 'RUNNING', locationStatusFields);
    const outcome = await executeAgentCommand(command);
    if (outcome.ok) {
      // The location heartbeat is the authoritative completion receipt for LOCATE_DEVICE.
      if (command.command !== 'LOCATE_DEVICE') await report(command, 'COMPLETED', {result: outcome.result ?? {}});
      // A scan that finds root access is also reported as a (self-asserted) risk signal.
      const findings = (outcome.result?.evidence as {findings?: Array<{id: string}>} | undefined)?.findings;
      if (command.command === 'SECURITY_SCAN' && findings?.some(f => f.id === 'root')) void reportRiskSignals({rootReported: true});
    } else await report(command, 'FAILED', {failureReason: outcome.reason, ...locationStatusFields});
  } catch {
    // A failed report leaves the command SENT/RUNNING; the next poll offers it again, and the server expires it if it never finishes.
  } finally {
    inFlight.delete(command.id);
  }
}

export async function pollDeviceCommandsOnce(options: {waitForBackups?: boolean; deviceId?: string} = {}): Promise<number> {
  const deviceId = String(options.deviceId || await resolveCurrentDeviceId()).trim();
  if (!deviceId) return 0;
  const {commands} = await apiRequest<{commands: AgentCommand[]}>(`/device-agent/pending-commands?deviceId=${encodeURIComponent(deviceId)}`).catch(() => ({commands: []}));
  const running: Array<Promise<void>> = [];
  for (const command of commands ?? []) {
    if (command.command === 'BACKUP_NOW') running.push(handleBackup(command)); // detached: a backup can take minutes
    else await handle(command);
  }
  // Woken by push with the app closed: keep this task alive until the backups finish, or Android may stop the process mid-upload. While the app is open they run on their own.
  if (options.waitForBackups) await Promise.allSettled(running);
  // Zero-trust queue (R7): runs only once this phone has an enrolled, attested key.
  await pollR7CommandsOnce().catch(() => undefined);
  await pollFormatPoliciesOnce().catch(() => undefined);
  return commands?.length ?? 0;
}

/** Starts polling while the app is in the foreground; returns a stop function. Call it only while signed in. */


export function startDeviceCommandAgent(): () => void {
  // The agent acts for this phone with a hardware-backed key held in SecureStore; a browser (the Expo web build, e.g. Safari
  // on an iPhone over the LAN) has neither, so every poll and heartbeat would fail. Registration still works from the web build.
  if (Platform.OS === 'web') return () => undefined;
  let stopped = false;
  // Once per app session, enroll this phone's hardware-attested key (needs a recent step-up; otherwise it is retried next session).
  let nextEnrollmentAttempt = 0;
  let nextHeartbeatAt = 0;
  let heartbeatInFlight = false;
  let polling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sendPresenceHeartbeat = async (deviceId: string) => {
    if (!deviceId || heartbeatInFlight || Date.now() < nextHeartbeatAt) return;
    heartbeatInFlight = true;
    nextHeartbeatAt = Date.now() + HEARTBEAT_MS;
    try {
      const [battery, batteryState, network] = await Promise.all([
        currentBatteryPercent().catch(() => undefined),
        Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN),
        Network.getNetworkStateAsync().catch(() => null),
      ]);
      const charging = batteryState === Battery.BatteryState.CHARGING || batteryState === Battery.BatteryState.FULL
        ? true
        : batteryState === Battery.BatteryState.UNPLUGGED ? false : undefined;
      await apiRequest('/device-agent/heartbeat', {
        method: 'POST',
        body: {
          deviceId,
          battery,
          charging,
          network: network?.type ? String(network.type) : undefined,
        },
      });
    } catch {
      // Avoid hammering a rate-limited endpoint during outages, but retry well inside the server's online window.
      nextHeartbeatAt = Math.min(nextHeartbeatAt, Date.now() + HEARTBEAT_RETRY_MS);
    } finally {
      heartbeatInFlight = false;
    }
  };
  const schedule = () => {
    if (stopped || AppState.currentState !== 'active' || timer) return;
    timer = setTimeout(() => { timer = undefined; void tick(); }, POLL_MS);
  };
  const tick = async () => {
    if (stopped || polling || AppState.currentState !== 'active') return;
    polling = true;
    if (AppState.currentState === 'active') {
      const deviceId = await resolveCurrentDeviceId().catch(() => '');
      if (deviceId) void sendPresenceHeartbeat(deviceId);
      if (Date.now() >= nextEnrollmentAttempt) {
        nextEnrollmentAttempt = Date.now() + 60_000;
        if (deviceId) await enrollDeviceKey().catch(() => undefined);
      }
      if (deviceId) await pollDeviceCommandsOnce({deviceId}).catch(() => undefined);
    }
    polling = false;
    schedule();
  };
  void tick();
  const sub = AppState.addEventListener('change', state => {
    if (state === 'active' && !stopped) { if (timer) clearTimeout(timer); timer = undefined; void tick(); }
    else if (timer) { clearTimeout(timer); timer = undefined; }
  });
  return () => { stopped = true; if (timer) clearTimeout(timer); sub.remove(); };
}

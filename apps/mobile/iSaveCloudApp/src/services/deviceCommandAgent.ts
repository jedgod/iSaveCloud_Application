import {AppState, Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';
import {getOfflineDeviceId} from '../offline/syncQueue';
import {apiRequest} from './api';
import {enrollDeviceKey} from './deviceEnrollment';
import {pollFormatPoliciesOnce} from './formatPolicyAgent';
import {pollR7CommandsOnce, reportRiskSignals} from './r7CommandAgent';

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
const inFlight = new Set<string>();

const reportPath = (command: string) => (command === 'SECURITY_SCAN' ? '/device-agent/security-scan-status' : '/device-agent/lost-mode-status');
const report = (command: AgentCommand, status: 'ACKNOWLEDGED' | 'RUNNING' | 'COMPLETED' | 'FAILED', extra: Record<string, unknown> = {}) =>
  apiRequest(reportPath(command.command), {method: 'POST', body: {commandId: command.id, status, ...extra}});

export async function executeAgentCommand(command: AgentCommand): Promise<Outcome> {
  try {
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
    await report(command, 'ACKNOWLEDGED');
    await report(command, 'RUNNING');
    const outcome = await executeAgentCommand(command);
    if (outcome.ok) {
      await report(command, 'COMPLETED', {result: outcome.result ?? {}});
      // A scan that finds root access is also reported as a (self-asserted) risk signal.
      const findings = (outcome.result?.evidence as {findings?: Array<{id: string}>} | undefined)?.findings;
      if (command.command === 'SECURITY_SCAN' && findings?.some(f => f.id === 'root')) void reportRiskSignals({rootReported: true});
    }
    else await report(command, 'FAILED', {failureReason: outcome.reason});
  } catch {
    // A failed report leaves the command SENT/RUNNING; the next poll offers it again, and the server expires it if it never finishes.
  } finally {
    inFlight.delete(command.id);
  }
}

export async function pollDeviceCommandsOnce(): Promise<number> {
  const deviceId = await getOfflineDeviceId();
  if (!deviceId) return 0;
  const {commands} = await apiRequest<{commands: AgentCommand[]}>(`/device-agent/pending-commands?deviceId=${encodeURIComponent(deviceId)}`).catch(() => ({commands: []}));
  for (const command of commands ?? []) await handle(command);
  // Zero-trust queue (R7): runs only once this phone has an enrolled, attested key.
  await pollR7CommandsOnce().catch(() => undefined);
  await pollFormatPoliciesOnce().catch(() => undefined);
  return commands?.length ?? 0;
}

/** Starts polling while the app is in the foreground; returns a stop function. Call it only while signed in. */


export function startDeviceCommandAgent(): () => void {
  let stopped = false;
  // Once per app session, enroll this phone's hardware-attested key (needs a recent step-up; otherwise it is retried next session).
  let nextEnrollmentAttempt = 0;
  let polling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped || polling) return;
    polling = true;
    if (AppState.currentState === 'active') {
      if (Date.now() >= nextEnrollmentAttempt) {
        nextEnrollmentAttempt = Date.now() + 60_000;
        await enrollDeviceKey().catch(() => undefined);
      }
      await pollDeviceCommandsOnce().catch(() => undefined);
    }
    polling = false;
    if (!stopped) timer = setTimeout(tick, POLL_MS);
  };
  void tick();
  const sub = AppState.addEventListener('change', state => { if (state === 'active' && !stopped) { if (timer) clearTimeout(timer); void tick(); } });
  return () => { stopped = true; if (timer) clearTimeout(timer); sub.remove(); };
}

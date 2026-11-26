// Recovery > Device Triggers: what the person has issued from this phone, kept so the "Trigger Action Performed" table does not lose refused attempts, notices,
// cases and enrollment (the server only records the commands it accepted). Non-secret (action names, status, short reason, time), stored in the app's own folder
// and removed on sign-out and before the next sign-in, like the other per-account local copies. Never throws: a storage problem just means an emptier table.
import {File, Paths} from 'expo-file-system';
import type {TriggerRow} from './deviceTriggers.service';

const FILE_NAME = 'trigger-history.json';
const MAX_ROWS = 100;

type Stored = Record<string, TriggerRow[]>;
const file = () => new File(Paths.document, FILE_NAME);

async function read(): Promise<Stored> {
  try {
    const target = file();
    if (!target.exists) return {};
    const parsed = JSON.parse(await target.text()) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

export async function loadLocalHistory(deviceId: string): Promise<TriggerRow[]> {
  const all = await read();
  return Array.isArray(all[deviceId]) ? all[deviceId] : [];
}

export async function recordLocalHistory(deviceId: string, row: TriggerRow): Promise<void> {
  try {
    const all = await read();
    all[deviceId] = [row, ...(all[deviceId] || [])].slice(0, MAX_ROWS);
    const target = file();
    if (!target.exists) target.create();
    target.write(JSON.stringify(all));
  } catch {
    // best effort
  }
}

/** Sign-out / next sign-in: nothing from the previous account stays behind. */
export function clearTriggerHistory(): void {
  try {
    const target = file();
    if (target.exists) target.delete();
  } catch {
    // best effort
  }
}

// Recovery > Device Triggers: what the person has issued from this phone, kept so the "Trigger Action Performed" table does not lose refused attempts, notices,
// cases and enrollment (the server only records the commands it accepted). Non-secret (action names, status, short reason, time), stored in the app's own folder
// and removed on sign-out and before the next sign-in, like the other per-account local copies. Never throws: a storage problem just means an emptier table.
// Dismissing a row only adds its key to a "hidden" list here; no record is deleted by dismissal, and the server's history is not touched.
import {File, Paths} from 'expo-file-system';
import type {TriggerRow} from './deviceTriggers.service';

const FILE_NAME = 'trigger-history.json';
const MAX_ROWS = 100;
const MAX_DISMISSED = 300;

type Stored = {rows: Record<string, TriggerRow[]>; dismissed: Record<string, string[]>; archived: Record<string, string[]>};
const file = () => new File(Paths.document, FILE_NAME);

async function read(): Promise<Stored> {
  try {
    const target = file();
    if (!target.exists) return {rows: {}, dismissed: {}, archived: {}};
    const parsed = JSON.parse(await target.text()) as unknown;
    if (parsed && typeof parsed === 'object' && 'rows' in (parsed as object)) {
      const value = parsed as Partial<Stored>;
      const map = <T,>(x: T | undefined) => (x && typeof x === 'object' ? x : ({} as T));
      return {rows: map(value.rows), dismissed: map(value.dismissed), archived: map(value.archived)};
    }
    return {rows: parsed && typeof parsed === 'object' ? (parsed as Stored['rows']) : {}, dismissed: {}, archived: {}}; // the first version stored rows only
  } catch {
    return {rows: {}, dismissed: {}, archived: {}};
  }
}

function write(state: Stored): void {
  try {
    const target = file();
    if (!target.exists) target.create();
    target.write(JSON.stringify(state));
  } catch {
    // best effort
  }
}

export async function loadLocalState(deviceId: string): Promise<{rows: TriggerRow[]; dismissed: string[]; archived: string[]}> {
  const all = await read();
  const list = (x: unknown): string[] => (Array.isArray(x) ? (x as string[]) : []);
  return {rows: Array.isArray(all.rows[deviceId]) ? all.rows[deviceId] : [], dismissed: list(all.dismissed[deviceId]), archived: list(all.archived[deviceId])};
}

export async function recordLocalHistory(deviceId: string, row: TriggerRow): Promise<void> {
  const all = await read();
  all.rows[deviceId] = [row, ...(all.rows[deviceId] || [])].slice(0, MAX_ROWS);
  write(all);
}

/** Hide one row from the table. The row itself, and anything the server holds, stays. */
export async function dismissLocal(deviceId: string, key: string): Promise<void> {
  const all = await read();
  const list = all.dismissed[deviceId] || [];
  if (!list.includes(key)) all.dismissed[deviceId] = [...list, key].slice(-MAX_DISMISSED);
  write(all);
}

/** Remember that these rows were filed in the Activity Log, so they are not sent again. (The server also ignores a repeat.) */
export async function markArchived(deviceId: string, keys: string[]): Promise<void> {
  const all = await read();
  all.archived[deviceId] = [...new Set([...(all.archived[deviceId] || []), ...keys])].slice(-MAX_DISMISSED);
  write(all);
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

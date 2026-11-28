import {Directory, File} from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

/**
 * The folders the owner chose to back up. Android does not let an app read the whole phone, so the owner grants access to specific folders once (the system folder picker); a backup
 * requested from the desktop then reads only those folders. Nothing outside them is ever read. The list is kept on the device (SecureStore); only file CONTENTS leave it, encrypted
 * on the phone before upload.
 */
const KEY = 'isavecloud.backup-sources.v1';
const LAST_RUN_KEY = 'isavecloud.backup-last-run.v1';
export const MAX_SOURCES = 6;
const MAX_DEPTH = 8;

export type BackupSource = {uri: string; name: string; addedAt: string};
export type SourceFile = {uri: string; path: string; name: string; size: number; modifiedAt: number; mimeType: string; id?: string};
export type CollectSkipped = {tooLarge: number; unreadable: number; overLimit: number; unchanged: number};

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', mov: 'video/quicktime',
  mkv: 'video/x-matroska', '3gp': 'video/3gpp', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf', txt: 'text/plain', json: 'application/json',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip', csv: 'text/csv',
};
export const mimeFor = (name: string) => MIME[String(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

function decodeName(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export async function listSources(): Promise<BackupSource[]> {
  try {
    const parsed = JSON.parse((await SecureStore.getItemAsync(KEY)) || '[]');
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.uri === 'string').slice(0, MAX_SOURCES) : [];
  } catch {
    return [];
  }
}

async function save(sources: BackupSource[]) {
  await SecureStore.setItemAsync(KEY, JSON.stringify(sources.slice(0, MAX_SOURCES)), {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
}

/** Opens the system folder picker. Returns the added source, or null if the owner cancelled. Throws if the list is full. */
export async function addSourceFolder(): Promise<BackupSource | null> {
  const current = await listSources();
  if (current.length >= MAX_SOURCES) throw new Error(`You can back up up to ${MAX_SOURCES} folders. Remove one first.`);
  let directory: Directory;
  try {
    directory = await Directory.pickDirectoryAsync();
  } catch {
    return null; // cancelled
  }
  if (!directory?.uri) return null;
  if (current.some(item => item.uri === directory.uri)) return current.find(item => item.uri === directory.uri) || null;
  const source: BackupSource = {uri: directory.uri, name: decodeName(directory.name || 'Folder').slice(0, 60) || 'Folder', addedAt: new Date().toISOString()};
  await save([...current, source]);
  return source;
}

export async function removeSource(uri: string) {
  await save((await listSources()).filter(item => item.uri !== uri));
}

export async function getLastRun(): Promise<number> {
  const value = Number(await SecureStore.getItemAsync(LAST_RUN_KEY));
  return Number.isFinite(value) ? value : 0;
}
export async function setLastRun(at: number) {
  await SecureStore.setItemAsync(LAST_RUN_KEY, String(at));
}

/**
 * Walks the chosen folders and returns the files that fit the limits. Files that cannot be read, are too large, or would exceed the run limits are counted, never silently
 * dropped. `sinceMs` (an incremental backup) leaves out files not modified since then.
 */
export async function collectFiles(
  sources: BackupSource[],
  limits: {maxFiles: number; maxFileBytes: number; maxTotalBytes: number; sinceMs?: number},
): Promise<{files: SourceFile[]; skipped: CollectSkipped; totalBytes: number}> {
  const files: SourceFile[] = [];
  const skipped: CollectSkipped = {tooLarge: 0, unreadable: 0, overLimit: 0, unchanged: 0};
  let totalBytes = 0;

  const walk = (directory: Directory, relative: string, depth: number) => {
    if (depth > MAX_DEPTH) return;
    let entries: Array<Directory | File>;
    try {
      entries = directory.list();
    } catch {
      skipped.unreadable += 1;
      return;
    }
    for (const entry of entries) {
      if (entry instanceof Directory) {
        walk(entry, `${relative}${decodeName(entry.name)}/`, depth + 1);
        continue;
      }
      let info;
      try {
        info = entry.info();
      } catch {
        skipped.unreadable += 1;
        continue;
      }
      if (!info.exists) continue;
      const size = Number(info.size ?? 0);
      const modifiedAt = Number(info.modificationTime ?? 0);
      const name = decodeName(entry.name);
      if (size <= 0) continue; // an empty file has nothing to protect
      if (size > limits.maxFileBytes) { skipped.tooLarge += 1; continue; }
      if (limits.sinceMs && modifiedAt && modifiedAt <= limits.sinceMs) { skipped.unchanged += 1; continue; }
      if (files.length >= limits.maxFiles || totalBytes + size > limits.maxTotalBytes) { skipped.overLimit += 1; continue; }
      files.push({uri: entry.uri, path: `${relative}${name}`.slice(0, 2000), name, size, modifiedAt, mimeType: mimeFor(name)});
      totalBytes += size;
    }
  };

  for (const source of sources) {
    try {
      walk(new Directory(source.uri), `${source.name}/`, 0);
    } catch {
      skipped.unreadable += 1;
    }
  }
  return {files, skipped, totalBytes};
}

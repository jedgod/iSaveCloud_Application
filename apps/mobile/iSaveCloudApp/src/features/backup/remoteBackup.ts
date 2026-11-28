import {tokenVault} from '../../security/tokenVault';
import {currentBatteryPercent} from '../../services/battery';
import {
  commitBackup,
  createBackupManifest,
  getBackupStorageUsage,
  prepareEncryptedBackupFile,
  uploadEncryptedObject,
  type EncryptedBackupFile,
} from './backup.service';
import * as FileSystem from 'expo-file-system/legacy';
import {backupKeyFingerprint, clearBackupStaging, deleteTemporaryBackupFile, getOrCreateBackupKey} from './crypto.service';
import {collectFiles, getLastRun, listSources, setLastRun, type CollectSkipped, type SourceFile} from './backupSources';
import {activeCategories, collectPhotos, exportContacts, recordPhotos, type ContactsExport} from './phoneData';

/**
 * Backs up the folders the owner chose, encrypted on the phone, into the server. Used when the desktop asks this phone to back up (a BACKUP_NOW command carries the id of the queued
 * backup, so the upload completes THAT backup) and when the owner starts one on the phone.
 *
 * Limits for one run, so the phone is not overwhelmed (the encrypted copies are staged in the app cache before upload): 2,000 files, 500 MB per file, 1.5 GB in total. Anything left out
 * is counted and reported, never silently dropped; a following backup picks up what changed.
 */
export const RUN_LIMITS = {maxFiles: 2000, maxFileBytes: 500 * 1024 * 1024, maxTotalBytes: 1536 * 1024 * 1024};
const MIN_BATTERY = 15;
const STORAGE_RESERVE = 150 * 1024 * 1024; // the phone keeps this much free; staging never eats into it
const MIN_STAGING = 20 * 1024 * 1024;

export class BackupRefusal extends Error {}
/** Nothing in the chosen folders changed since the last backup. Not a failure: a scheduled run reports it as "no changes" and nothing is stored. */
export class NothingToBackUp extends BackupRefusal {}

export type RunResult = {backupId: string; fileCount: number; bytes: number; skipped: CollectSkipped};

export async function runFolderBackup(input: {
  deviceId: string;
  backupId?: string; // the queued request being fulfilled, when the desktop asked
  backupType?: string; // FULL backs up everything in the folders; anything else only what changed since the last run
  minBattery?: number; // the policy's minimum battery percent for scheduled runs; defaults to the safety floor
  onProgress?: (percent: number, message: string) => void;
}): Promise<RunResult> {
  const token = (await tokenVault.load())?.accessToken;
  if (!token) throw new BackupRefusal('Sign in again on the phone before backing up.');
  const sources = await listSources();
  const categories = await activeCategories();
  if (!sources.length && !categories.photos && !categories.contacts) throw new BackupRefusal('Nothing is chosen to back up on the phone yet. Open Storage & Backup on the phone and add folders, or turn on Photos & videos or Contacts.');

  const battery = await currentBatteryPercent();
  const floor = Math.max(MIN_BATTERY, Math.min(100, Math.round(input.minBattery ?? 0)));
  if (battery !== undefined && battery < floor) throw new BackupRefusal(`The phone battery is at ${battery}%. Charge it above ${floor}% and try again.`);

  input.onProgress?.(3, 'Checking storage quota…');
  const usage = await getBackupStorageUsage(token);
  if (usage.entitlementStatus !== 'ACTIVE') throw new BackupRefusal('An active backup subscription is required.');
  if (usage.overQuota || usage.availableBytes <= 0) throw new BackupRefusal('There is no backup storage left on the plan.');

  const startedAt = Date.now();
  const sinceMs = String(input.backupType || 'FULL').toUpperCase() === 'FULL' ? 0 : await getLastRun();
  input.onProgress?.(6, 'Reading the chosen folders…');
  await clearBackupStaging(); // leftovers of an interrupted run
  // Encrypted copies are staged on the phone before upload, so a run is sized to the phone's free space (a nearly full phone backs up less per run, never fills up).
  const free = await FileSystem.getFreeDiskStorageAsync().catch(() => Number.POSITIVE_INFINITY);
  const staging = Math.floor((free - STORAGE_RESERVE) * 0.7);
  if (staging < MIN_STAGING) throw new BackupRefusal(`The phone is almost out of storage (${Math.max(0, Math.round(free / 1024 / 1024))} MB free). Free up some space and try again.`);
  const limits = {...RUN_LIMITS, maxTotalBytes: Math.min(RUN_LIMITS.maxTotalBytes, usage.availableBytes, staging), sinceMs};
  const found = await collectFiles(sources, limits);
  const notes: string[] = [];
  const addSkips = (more: CollectSkipped) => { for (const key of Object.keys(more) as Array<keyof CollectSkipped>) found.skipped[key] += more[key]; };
  if (categories.photos) {
    input.onProgress?.(7, 'Reading photos and videos…');
    const photos = await collectPhotos(limits, {files: found.files.length, bytes: found.totalBytes}, String(input.backupType || 'FULL').toUpperCase() === 'FULL');
    found.files.push(...photos.files); found.totalBytes += photos.totalBytes; addSkips(photos.skipped);
    if (!photos.files.length) notes.push(photos.skipped.unreadable ? 'Photos could not be read.' : 'No new photos or videos.');
  }
  let contacts: {file: SourceFile; commit: () => Promise<void>; cleanup: () => void} | null = null;
  if (categories.contacts) {
    input.onProgress?.(7, 'Reading contacts…');
    const exported: ContactsExport = await exportContacts(sinceMs > 0);
    if ('none' in exported) notes.push(exported.none);
    else { contacts = exported; found.files.push(exported.file); found.totalBytes += exported.file.size; }
  }
  if (!found.files.length) {
    contacts?.cleanup();
    const parts = [sources.length ? (found.skipped.unchanged ? 'Nothing has changed in the chosen folders since the last backup.' : found.skipped.unreadable ? 'The chosen folders could not be read. Choose them again in Storage & Backup.' : 'The chosen folders have no files to back up.') : '', ...notes].filter(Boolean);
    const why = parts.join(' ') || 'Nothing to back up.';
    // "Nothing new" is not a failure; an unreadable source is.
    throw found.skipped.unreadable ? new BackupRefusal(why) : new NothingToBackUp(why);
  }

  // Two sources can hold a file of the same name (the same WhatsApp picture in two folders). Uploads are matched to their local file by path, so every path in one backup must be unique.
  const seen = new Set<string>();
  for (const file of found.files) {
    let path = file.path; let n = 1;
    while (seen.has(path)) { n += 1; const dot = file.path.lastIndexOf('.'); path = dot > file.path.lastIndexOf('/') ? `${file.path.slice(0, dot)} (${n})${file.path.slice(dot)}` : `${file.path} (${n})`; }
    seen.add(path); file.path = path;
  }

  const key = await getOrCreateBackupKey();
  const staged: EncryptedBackupFile[] = [];
  try {
    let done = 0;
    for (const file of found.files) {
      try {
        staged.push(await prepareEncryptedBackupFile({sourceUri: file.uri, path: file.path, displayName: file.name, mimeType: file.mimeType, snapshotKeyBase64: key, modifiedAt: file.modifiedAt ? new Date(file.modifiedAt).toISOString() : undefined}));
      } catch {
        found.skipped.unreadable += 1; // one unreadable file must not sink the whole backup
      }
      done += 1;
      input.onProgress?.(8 + Math.round((done / found.files.length) * 40), `Encrypting ${done} of ${found.files.length}…`);
    }
    if (!staged.length) throw new BackupRefusal('None of the files could be read for backup.');

    input.onProgress?.(50, 'Requesting the upload session…');
    const session = await createBackupManifest(token, {deviceId: input.deviceId, clientWrappedKey: await backupKeyFingerprint(key), files: staged, backupId: input.backupId});
    const byPath = new Map(staged.map(file => [file.path, file]));
    let uploaded = 0;
    for (const entry of session.uploadUrls) {
      const local = byPath.get(entry.path);
      if (!local) throw new Error(`Missing encrypted file for ${entry.path}.`);
      await uploadEncryptedObject(entry.url, local.encryptedUri);
      uploaded += 1;
      input.onProgress?.(50 + Math.round((uploaded / session.uploadUrls.length) * 44), `Uploading ${uploaded} of ${session.uploadUrls.length}…`);
    }
    input.onProgress?.(95, 'Verifying and committing…');
    await commitBackup(token, session.backupId);
    // The folder baseline moves only when nothing was left behind for size, or the leftovers would never be backed up.
    if (!found.skipped.overLimit) await setLastRun(startedAt);
    const stagedPaths = new Set(staged.map(file => file.path));
    await recordPhotos(found.files.filter(file => file.id && stagedPaths.has(file.path)).map(file => file.id as string)).catch(() => undefined);
    await contacts?.commit().catch(() => undefined); // remembered only now that the upload committed, so a failed run retries the contacts
    return {backupId: session.backupId, fileCount: staged.length, bytes: staged.reduce((sum, file) => sum + file.plaintextSizeBytes, 0), skipped: found.skipped};
  } finally {
    contacts?.cleanup();
    await Promise.allSettled(staged.map(file => deleteTemporaryBackupFile(file.encryptedUri)));
  }
}

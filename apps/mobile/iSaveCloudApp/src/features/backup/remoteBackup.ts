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
import {deleteTemporaryBackupFile, getOrCreateBackupKey} from './crypto.service';
import {collectFiles, getLastRun, listSources, setLastRun, type CollectSkipped, type SourceFile} from './backupSources';
import {activeCategories, collectPhotos, exportContacts, getPhotosLastRun, setPhotosLastRun, type ContactsExport} from './phoneData';

/**
 * Backs up the folders the owner chose, encrypted on the phone, into the server. Used when the desktop asks this phone to back up (a BACKUP_NOW command carries the id of the queued
 * backup, so the upload completes THAT backup) and when the owner starts one on the phone.
 *
 * Limits for one run, so the phone is not overwhelmed (the encrypted copies are staged in the app cache before upload): 2,000 files, 500 MB per file, 1.5 GB in total. Anything left out
 * is counted and reported, never silently dropped; a following backup picks up what changed.
 */
export const RUN_LIMITS = {maxFiles: 2000, maxFileBytes: 500 * 1024 * 1024, maxTotalBytes: 1536 * 1024 * 1024};
const MIN_BATTERY = 15;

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
  const limits = {...RUN_LIMITS, maxTotalBytes: Math.min(RUN_LIMITS.maxTotalBytes, usage.availableBytes), sinceMs};
  const found = await collectFiles(sources, limits);
  const notes: string[] = [];
  const photosStartedAt = Date.now();
  const addSkips = (more: CollectSkipped) => { for (const key of Object.keys(more) as Array<keyof CollectSkipped>) found.skipped[key] += more[key]; };
  if (categories.photos) {
    input.onProgress?.(7, 'Reading photos and videos…');
    const photos = await collectPhotos({...limits, sinceMs: String(input.backupType || 'FULL').toUpperCase() === 'FULL' ? 0 : await getPhotosLastRun()}, {files: found.files.length, bytes: found.totalBytes});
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
    const session = await createBackupManifest(token, {deviceId: input.deviceId, clientWrappedKey: key, files: staged, backupId: input.backupId});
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
    await setLastRun(startedAt);
    if (categories.photos) await setPhotosLastRun(photosStartedAt).catch(() => undefined);
    await contacts?.commit().catch(() => undefined); // remembered only now that the upload committed, so a failed run retries the contacts
    return {backupId: session.backupId, fileCount: staged.length, bytes: staged.reduce((sum, file) => sum + file.plaintextSizeBytes, 0), skipped: found.skipped};
  } finally {
    contacts?.cleanup();
    await Promise.allSettled(staged.map(file => deleteTemporaryBackupFile(file.encryptedUri)));
  }
}

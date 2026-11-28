import * as Contacts from 'expo-contacts/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import {File} from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import {mimeFor, type CollectSkipped, type SourceFile} from './backupSources';

/**
 * Photos, videos and contacts: what the owner can also include in a backup besides chosen folders. Each is an explicit switch, off until the owner turns it on AND Android grants the
 * permission; turning one off stops it being read. Photos/videos are read through the media library and encrypted on the phone like any file. Contacts are exported as one standard
 * vCard (.vcf) file that any phone can import, then encrypted. Nothing leaves the phone unencrypted.
 */
const KEY = 'isavecloud.backup-categories.v1';
const CONTACTS_HASH_KEY = 'isavecloud.backup-contacts-hash.v1';
const PHOTOS_LAST_KEY = 'isavecloud.backup-photos-last.v1';
const PAGE = 200;

export type BackupCategories = {photos: boolean; contacts: boolean};
export type CategoryName = keyof BackupCategories;

export async function getCategories(): Promise<BackupCategories> {
  try {
    const parsed = JSON.parse((await SecureStore.getItemAsync(KEY)) || '{}');
    return {photos: parsed?.photos === true, contacts: parsed?.contacts === true};
  } catch {
    return {photos: false, contacts: false};
  }
}

async function save(next: BackupCategories) {
  await SecureStore.setItemAsync(KEY, JSON.stringify(next), {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
}

async function hasPermission(name: CategoryName): Promise<boolean> {
  try {
    const result = name === 'photos' ? await MediaLibrary.getPermissionsAsync(false, ['photo', 'video']) : await Contacts.getPermissionsAsync();
    return result.granted === true;
  } catch {
    return false;
  }
}

/**
 * Turns a category on or off. Turning on asks Android for the permission and only keeps the switch on if it is granted; the returned message says why when it is not.
 */
export async function setCategory(name: CategoryName, enabled: boolean): Promise<{enabled: boolean; message?: string}> {
  const current = await getCategories();
  if (!enabled) {
    await save({...current, [name]: false});
    return {enabled: false};
  }
  let granted = await hasPermission(name);
  if (!granted) {
    try {
      const result = name === 'photos' ? await MediaLibrary.requestPermissionsAsync(false, ['photo', 'video']) : await Contacts.requestPermissionsAsync();
      granted = result.granted === true;
    } catch {
      granted = false;
    }
  }
  if (!granted) {
    await save({...current, [name]: false});
    return {enabled: false, message: `Android did not allow access to ${name === 'photos' ? 'photos and videos' : 'contacts'}. You can allow it in the phone’s Settings → Apps → iSaveCloud → Permissions.`};
  }
  await save({...current, [name]: true});
  // Newly switched on: the first backup takes everything, not just what is new since the last run.
  await (name === 'photos' ? SecureStore.deleteItemAsync(PHOTOS_LAST_KEY) : SecureStore.deleteItemAsync(CONTACTS_HASH_KEY)).catch(() => undefined);
  return {enabled: true};
}

/** The categories that are on AND still permitted (a permission taken away in Settings turns the category off for the run). */
export async function activeCategories(): Promise<BackupCategories> {
  const wanted = await getCategories();
  return {photos: wanted.photos && (await hasPermission('photos')), contacts: wanted.contacts && (await hasPermission('contacts'))};
}

/** When photos were last backed up (0 = never, so the next run takes the whole library). Kept apart from the folder baseline so switching photos on later still backs up old pictures. */
export async function getPhotosLastRun(): Promise<number> {
  const value = Number(await SecureStore.getItemAsync(PHOTOS_LAST_KEY));
  return Number.isFinite(value) ? value : 0;
}
export async function setPhotosLastRun(at: number) {
  await SecureStore.setItemAsync(PHOTOS_LAST_KEY, String(at));
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Photos and videos not yet backed up. `sinceMs` (an incremental run) takes only items created after it; newest first, so a very large library is backed up from the most recent
 * pictures over successive runs (the limits apply per run, and what is left over is counted, never dropped silently).
 */
export async function collectPhotos(limits: {maxFiles: number; maxFileBytes: number; maxTotalBytes: number; sinceMs?: number}, already: {files: number; bytes: number}): Promise<{files: SourceFile[]; skipped: CollectSkipped; totalBytes: number}> {
  const files: SourceFile[] = [];
  const skipped: CollectSkipped = {tooLarge: 0, unreadable: 0, overLimit: 0, unchanged: 0};
  let totalBytes = 0;
  let after: string | undefined;
  for (;;) {
    let page;
    try {
      page = await MediaLibrary.getAssetsAsync({first: PAGE, after, mediaType: ['photo', 'video'], sortBy: [[MediaLibrary.SortBy.creationTime, false]], createdAfter: limits.sinceMs || undefined});
    } catch {
      skipped.unreadable += 1;
      break;
    }
    for (const asset of page.assets) {
      let size = 0;
      try {
        const info = new File(asset.uri).info();
        if (!info.exists) continue;
        size = Number(info.size ?? 0);
      } catch {
        skipped.unreadable += 1;
        continue;
      }
      if (size <= 0) continue;
      if (size > limits.maxFileBytes) { skipped.tooLarge += 1; continue; }
      if (already.files + files.length >= limits.maxFiles || already.bytes + totalBytes + size > limits.maxTotalBytes) { skipped.overLimit += 1; continue; }
      const taken = new Date(asset.creationTime || asset.modificationTime || Date.now());
      files.push({uri: asset.uri, path: `Photos/${taken.getFullYear()}-${pad(taken.getMonth() + 1)}/${asset.filename}`.slice(0, 2000), name: asset.filename, size, modifiedAt: asset.modificationTime || asset.creationTime || 0, mimeType: mimeFor(asset.filename)});
      totalBytes += size;
    }
    if (!page.hasNextPage || page.endCursor === after) break;
    after = page.endCursor;
    if (already.files + files.length >= limits.maxFiles) { skipped.overLimit += 1; break; } // stop paging; the rest is picked up by the next run
  }
  return {files, skipped, totalBytes};
}

function checksum(text: string) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${text.length}:${hash}`;
}

/**
 * Exports every contact as one vCard file in the app cache. An incremental run (`onlyIfChanged`) returns null when the address book is identical to the last backed-up one, so an
 * unchanged contact list is not stored again. `commit()` records that this export was backed up; call it only after the upload committed.
 */
export type ContactsExport = {file: SourceFile; commit: () => Promise<void>; cleanup: () => void} | {none: string};
export async function exportContacts(onlyIfChanged: boolean): Promise<ContactsExport> {
  let uri: string | undefined;
  try { uri = await Contacts.writeContactToFileAsync({}); } catch (error) { return {none: `Contacts could not be read (${error instanceof Error ? error.message.slice(0, 80) : 'unknown error'}).`}; }
  if (!uri) return {none: 'There are no contacts on this phone to back up.'};
  const file = new File(uri);
  const cleanup = () => { try { file.delete(); } catch { /* the cache is cleaned by Android anyway */ } };
  let text = '';
  try { text = file.textSync(); } catch { cleanup(); return {none: 'The exported contacts file could not be read.'}; }
  if (!text.trim() || !/BEGIN:VCARD/i.test(text)) { cleanup(); return {none: 'There are no contacts on this phone to back up.'}; }
  const sum = checksum(text);
  if (onlyIfChanged && (await SecureStore.getItemAsync(CONTACTS_HASH_KEY)) === sum) { cleanup(); return {none: 'Contacts have not changed since the last backup.'}; }
  const count = (text.match(/BEGIN:VCARD/gi) || []).length;
  return {
    file: {uri, path: `Contacts/contacts-${count}.vcf`, name: 'contacts.vcf', size: text.length, modifiedAt: Date.now(), mimeType: 'text/vcard'},
    commit: () => SecureStore.setItemAsync(CONTACTS_HASH_KEY, sum),
    cleanup,
  };
}

import * as Contacts from 'expo-contacts/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import {File} from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import {mimeFor, type CollectSkipped, type SourceFile} from './backupSources';

/**
 * Photos, videos and contacts: what the owner can also include in a backup besides chosen folders. Each is an explicit switch, off until the owner turns it on AND Android grants the
 * permission; turning one off stops it being read. Photos/videos are read through the media library and encrypted on the phone like any file. Contacts are exported as one standard
 * vCard (.vcf) file that any phone can import, then encrypted. Nothing leaves the phone unencrypted.
 */
const KEY = 'isavecloud.backup-categories.v1';
const CONTACTS_HASH_KEY = 'isavecloud.backup-contacts-hash.v1';
const LEDGER_NAME = 'photos-backed-up.v1.json';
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
  await (name === 'photos' ? clearPhotoLedger() : SecureStore.deleteItemAsync(CONTACTS_HASH_KEY)).catch(() => undefined);
  return {enabled: true};
}

/** The categories that are on AND still permitted (a permission taken away in Settings turns the category off for the run). */
export async function activeCategories(): Promise<BackupCategories> {
  const wanted = await getCategories();
  return {photos: wanted.photos && (await hasPermission('photos')), contacts: wanted.contacts && (await hasPermission('contacts'))};
}

/**
 * The photos and videos already backed up, by their media-library id (kept in a file: a library can hold thousands, too many for secure storage). A run takes only items not in it, newest
 * first, so a library too big for one run is finished over several runs instead of the leftovers being lost.
 */
const ledgerUri = () => (LegacyFileSystem.documentDirectory ? `${LegacyFileSystem.documentDirectory}${LEDGER_NAME}` : null);

export async function loadPhotoLedger(): Promise<Set<string>> {
  const uri = ledgerUri();
  if (!uri) return new Set();
  try {
    const parsed = JSON.parse(await LegacyFileSystem.readAsStringAsync(uri));
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export async function recordPhotos(ids: string[]) {
  const uri = ledgerUri();
  if (!uri || !ids.length) return;
  const ledger = await loadPhotoLedger();
  for (const id of ids) ledger.add(id);
  await LegacyFileSystem.writeAsStringAsync(uri, JSON.stringify([...ledger]));
}

async function clearPhotoLedger() {
  const uri = ledgerUri();
  if (uri) await LegacyFileSystem.deleteAsync(uri, {idempotent: true});
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Photos and videos not yet backed up. `sinceMs` (an incremental run) takes only items created after it; newest first, so a very large library is backed up from the most recent
 * pictures over successive runs (the limits apply per run, and what is left over is counted, never dropped silently).
 */
export async function collectPhotos(limits: {maxFiles: number; maxFileBytes: number; maxTotalBytes: number}, already: {files: number; bytes: number}, ignoreLedger: boolean): Promise<{files: SourceFile[]; skipped: CollectSkipped; totalBytes: number}> {
  const done = ignoreLedger ? new Set<string>() : await loadPhotoLedger();
  const files: SourceFile[] = [];
  const skipped: CollectSkipped = {tooLarge: 0, unreadable: 0, overLimit: 0, unchanged: 0};
  let totalBytes = 0;
  let after: string | undefined;
  for (;;) {
    let page;
    try {
      page = await MediaLibrary.getAssetsAsync({first: PAGE, after, mediaType: ['photo', 'video'], sortBy: [[MediaLibrary.SortBy.creationTime, false]]});
    } catch {
      skipped.unreadable += 1;
      break;
    }
    for (const asset of page.assets) {
      if (done.has(asset.id)) { skipped.unchanged += 1; continue; }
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
      files.push({id: asset.id, uri: asset.uri, path: `Photos/${taken.getFullYear()}-${pad(taken.getMonth() + 1)}/${asset.filename}`.slice(0, 2000), name: asset.filename, size, modifiedAt: asset.modificationTime || asset.creationTime || 0, mimeType: mimeFor(asset.filename)});
      totalBytes += size;
    }
    if (!page.hasNextPage || page.endCursor === after) break;
    after = page.endCursor;
    if (already.files + files.length >= limits.maxFiles || already.bytes + totalBytes >= limits.maxTotalBytes) { skipped.overLimit += 1; break; } // stop paging; the rest is picked up by the next run
  }
  return {files, skipped, totalBytes};
}

function checksum(text: string) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${text.length}:${hash}`;
}

const esc = (value?: string | null) => String(value ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
const vcardType = (label?: string | null, fallback = 'OTHER') => String(label || fallback).replace(/[^A-Za-z]/g, '').toUpperCase() || fallback;

/** One contact as a vCard 3.0 card (importable by Android, iPhone, Google Contacts and Outlook). */
function toVCard(contact: Contacts.Contact): string | null {
  const family = contact.lastName || '';
  const given = contact.firstName || '';
  const display = contact.name || [given, family].filter(Boolean).join(' ');
  const phones = (contact.phoneNumbers || []).filter(item => item?.number);
  const emails = (contact.emails || []).filter(item => item?.email);
  if (!display && !phones.length && !emails.length) return null;
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${esc(family)};${esc(given)};${esc(contact.middleName)};;`, `FN:${esc(display || phones[0]?.number || emails[0]?.email)}`];
  if (contact.nickname) lines.push(`NICKNAME:${esc(contact.nickname)}`);
  if (contact.company || contact.department) lines.push(`ORG:${esc(contact.company)};${esc(contact.department)}`);
  if (contact.jobTitle) lines.push(`TITLE:${esc(contact.jobTitle)}`);
  for (const phone of phones) lines.push(`TEL;TYPE=${vcardType(phone.label, 'VOICE')}:${esc(phone.number)}`);
  for (const mail of emails) lines.push(`EMAIL;TYPE=INTERNET,${vcardType(mail.label, 'OTHER')}:${esc(mail.email)}`);
  for (const address of contact.addresses || []) {
    if (!(address.street || address.city || address.region || address.postalCode || address.country)) continue;
    lines.push(`ADR;TYPE=${vcardType(address.label, 'OTHER')}:;;${esc(address.street)};${esc(address.city)};${esc(address.region)};${esc(address.postalCode)};${esc(address.country)}`);
  }
  const birthday = contact.birthday;
  if (birthday?.month !== undefined && birthday?.day !== undefined) lines.push(`BDAY:${birthday.year ? String(birthday.year).padStart(4, '0') : '--'}${birthday.year ? '-' : ''}${String(birthday.month + 1).padStart(2, '0')}-${String(birthday.day).padStart(2, '0')}`);
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

/**
 * Exports every contact as one vCard file in the app's staging folder. An incremental run (`onlyIfChanged`) reports "none" when the address book is identical to the last backed-up one, so
 * an unchanged contact list is not stored again. `commit()` records that this export was backed up; call it only after the upload committed. (The library's own export-to-file only handles
 * one contact at a time on Android, so the cards are built here from the contact list.)
 */
export type ContactsExport = {file: SourceFile; commit: () => Promise<void>; cleanup: () => void} | {none: string};
export async function exportContacts(onlyIfChanged: boolean): Promise<ContactsExport> {
  const cards: string[] = [];
  try {
    let offset = 0;
    for (;;) {
      const page = await Contacts.getContactsAsync({fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers, Contacts.Fields.Emails, Contacts.Fields.Company, Contacts.Fields.JobTitle, Contacts.Fields.Department, Contacts.Fields.Addresses, Contacts.Fields.Birthday, Contacts.Fields.Nickname], pageSize: 500, pageOffset: offset, sort: Contacts.SortTypes.FirstName});
      for (const contact of page.data) {
        const card = toVCard(contact);
        if (card) cards.push(card);
      }
      if (!page.hasNextPage || !page.data.length) break;
      offset += page.data.length;
    }
  } catch (error) {
    return {none: `Contacts could not be read (${error instanceof Error ? error.message.slice(0, 80) : 'unknown error'}).`};
  }
  if (!cards.length) return {none: 'There are no contacts on this phone to back up.'};
  const text = `${cards.join('\r\n')}\r\n`;
  const sum = checksum(text);
  if (onlyIfChanged && (await SecureStore.getItemAsync(CONTACTS_HASH_KEY)) === sum) return {none: 'Contacts have not changed since the last backup.'};
  const dir = LegacyFileSystem.documentDirectory ? `${LegacyFileSystem.documentDirectory}backup-staging/` : null;
  if (!dir) return {none: 'The phone has no place to prepare the contacts file.'};
  const uri = `${dir}contacts-${Date.now()}.vcf`;
  try {
    await LegacyFileSystem.makeDirectoryAsync(dir, {intermediates: true}).catch(() => undefined);
    await LegacyFileSystem.writeAsStringAsync(uri, text);
  } catch {
    return {none: 'The contacts file could not be written (is the phone out of space?).'};
  }
  return {
    file: {uri, path: `Contacts/contacts-${cards.length}.vcf`, name: 'contacts.vcf', size: text.length, modifiedAt: Date.now(), mimeType: 'text/vcard'},
    commit: () => SecureStore.setItemAsync(CONTACTS_HASH_KEY, sum),
    cleanup: () => { void LegacyFileSystem.deleteAsync(uri, {idempotent: true}).catch(() => undefined); },
  };
}

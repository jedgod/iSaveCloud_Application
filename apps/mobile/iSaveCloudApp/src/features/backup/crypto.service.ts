import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import {unwrapKey, wrapKey} from './keyWrap';
import NativeCrypto from '../../../modules/isavecloud-crypto/src';

const DEVICE_BACKUP_KEY = 'isavecloud.backup-master-key.v2';
const DEFAULT_CHUNK_SIZE = 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]!);
  }
  return globalThis.btoa(binary);
}

function isValidAes256Key(value: string): boolean {
  try {
    return globalThis.atob(value).length === 32;
  } catch {
    return false;
  }
}

export async function getOrCreateBackupKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_BACKUP_KEY);
  if (existing) {
    if (!isValidAes256Key(existing)) {
      throw new Error('Stored backup key has an invalid length.');
    }
    return existing;
  }

  const keyBase64 = bytesToBase64(Crypto.getRandomBytes(32));
  await SecureStore.setItemAsync(DEVICE_BACKUP_KEY, keyBase64, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return keyBase64;
}

/**
 * Encrypted copies wait here until they are uploaded. This is the app's own files folder, NOT the cache: when a phone is nearly out of space Android empties app caches, which deleted
 * staged files in the middle of a backup. Leftovers from an interrupted run are removed at the start of the next one.
 */
const stagingDirectory = () => (FileSystem.documentDirectory ? `${FileSystem.documentDirectory}backup-staging/` : null);

export async function clearBackupStaging() {
  const dir = stagingDirectory();
  if (dir) await FileSystem.deleteAsync(dir, {idempotent: true}).catch(() => undefined);
}

export async function encryptFileForBackup(
  sourceUri: string,
  keyBase64: string,
) {
  const dir = stagingDirectory();
  if (!dir) {
    throw new Error('Encryption staging directory is unavailable.');
  }
  await FileSystem.makeDirectoryAsync(dir, {intermediates: true}).catch(() => undefined);
  const destination = `${dir}backup-${Crypto.randomUUID()}.iscenc`;
  try {
    const result = await NativeCrypto.encryptFile(
      sourceUri,
      destination,
      keyBase64,
      DEFAULT_CHUNK_SIZE,
    );
    return {...result, encryptedUri: result.outputUri};
  } catch (error) {
    await FileSystem.deleteAsync(destination, {idempotent: true});
    throw error;
  }
}

export async function decryptDownloadedFile(
  encryptedUri: string,
  keyBase64: string,
) {
  if (!FileSystem.cacheDirectory) {
    throw new Error('Decryption cache directory is unavailable.');
  }
  const destination = `${FileSystem.cacheDirectory}restore-${Crypto.randomUUID()}.bin`;
  try {
    const result = await NativeCrypto.decryptFile(
      encryptedUri,
      destination,
      keyBase64,
    );
    return {...result, plainUri: result.outputUri};
  } catch (error) {
    await FileSystem.deleteAsync(destination, {idempotent: true});
    throw error;
  }
}

export async function deleteTemporaryBackupFile(uri: string): Promise<void> {
  await FileSystem.deleteAsync(uri, {idempotent: true});
}

const WRAPPED_KEY_STORE = 'isavecloud.backup-key-wrapped.v1';

/** What the server is given about the backup key: the passphrase-wrapped copy if the owner made one ('wrap1:'), otherwise only a fingerprint ('fp1:'). Never the raw key. */
export async function backupKeyFingerprint(keyBase64: string): Promise<string> {
  const wrapped = await SecureStore.getItemAsync(WRAPPED_KEY_STORE).catch(() => null);
  if (wrapped) return `wrap1:${wrapped}`;
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, keyBase64);
  return `fp1:${digest}`;
}

/** Wraps the backup key with a passphrase the owner chooses and returns a code that is safe to keep anywhere (it is useless without the passphrase). Later backups also send this wrapped copy to the server. */
export async function exportWrappedBackupKeyCode(passphrase: string): Promise<string> {
  const key = await getOrCreateBackupKey();
  const wrapped = wrapKey(key, passphrase, n => Crypto.getRandomBytes(n));
  await SecureStore.setItemAsync(WRAPPED_KEY_STORE, wrapped);
  return `ISCKEY2-${wrapped.replace(/=+$/, '').match(/.{1,6}/g)!.join('-')}`;
}

/** The backup key as a recovery code the owner writes down or stores in a password manager; grouped so it can be copied by eye. Needed to restore on a new phone. */
export async function exportBackupKeyCode(): Promise<string> {
  const key = await getOrCreateBackupKey();
  return `ISCKEY1-${key.replace(/=+$/, '').match(/.{1,6}/g)!.join('-')}`;
}

/** Puts a previously exported recovery code on this phone so older backups can be decrypted here. Replaces this phone's key, so the owner must confirm first. */
export async function importBackupKeyCode(code: string, passphrase?: string): Promise<void> {
  const trimmed = code.trim();
  const wrapped = /^ISCKEY2-/i.test(trimmed);
  const body = trimmed.replace(/^ISCKEY[12]-/i, '').replace(/[\s-]/g, '');
  const padded = body + '='.repeat((4 - (body.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]+=*$/.test(padded)) throw new Error('That recovery code is not valid.');
  let key = padded;
  if (wrapped) {
    if (!passphrase) throw new Error('Enter the passphrase you chose when you saved this code.');
    key = unwrapKey(padded, passphrase);
  }
  if (!isValidAes256Key(key)) throw new Error('That recovery code is not valid.');
  await SecureStore.setItemAsync(DEVICE_BACKUP_KEY, key, {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
  await SecureStore.deleteItemAsync(WRAPPED_KEY_STORE).catch(() => undefined);
}

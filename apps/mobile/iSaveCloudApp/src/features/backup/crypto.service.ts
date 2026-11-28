import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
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

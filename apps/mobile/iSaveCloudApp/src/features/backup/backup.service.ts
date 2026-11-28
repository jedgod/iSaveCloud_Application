import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import {z} from 'zod';
import {requireFeature} from '../../config/features';
import {apiRequest} from '../../services/api';
import {createIdempotencyKey} from '../../services/idempotency';
import {
  deleteTemporaryBackupFile,
  backupKeyFingerprint,
  getOrCreateBackupKey,
  decryptDownloadedFile,
  encryptFileForBackup,
} from './crypto.service';

const upload = z.object({
  backupId: z.string(),
  reservationId: z.string(),
  state: z.literal('uploading'),
  uploadUrls: z.array(
    z.object({path: z.string(), url: z.string().url(), expiresAt: z.string()}),
  ),
});

const commit = z.object({
  backupId: z.string(),
  state: z.literal('verified'),
  integrityVerified: z.literal(true),
  restoreTestPassed: z.boolean(),
});

export const storageUsageSchema = z.object({
  plan: z.enum(['free', 'basic', 'pro', 'enterprise']),
  entitlementStatus: z.enum(['ACTIVE', 'EXPIRED']),
  totalBytes: z.number().nonnegative(),
  usedBytes: z.number().nonnegative(),
  reservedBytes: z.number().nonnegative(),
  availableBytes: z.number().nonnegative(),
  overQuota: z.boolean(),
});

export type EncryptedBackupFile = {
  path: string;
  displayName: string;
  mimeType: string;
  plaintextSizeBytes: number;
  encryptedSizeBytes: number;
  plaintextHash: string;
  encryptedHash: string;
  encryptionFormat: 'ISCENC01';
  encryptionChunkSize: number;
  noncePrefixBase64: string;
  encryptedUri: string;
  modifiedAt?: string;
};

type RunBackupInput = {
  token: string;
  deviceId: string;
  files?: EncryptedBackupFile[];
  snapshotPayload?: Record<string, unknown>;
  onProgress?: (message: string) => void;
};

type RunBackupResult = {
  ok: true;
  backupId: string;
  fileCount: number;
};

type SnapshotSource = {
  sourceUri: string;
  path: string;
  displayName: string;
  mimeType: string;
};

function nowIso(): string {
  return new Date().toISOString();
}

function ensureCacheDirectory(): string {
  if (!FileSystem.cacheDirectory) {
    throw new Error('Backup cache directory is unavailable.');
  }
  return FileSystem.cacheDirectory;
}

async function createSnapshotSource(
  deviceId: string,
  payload: Record<string, unknown>,
): Promise<SnapshotSource> {
  const cacheDirectory = ensureCacheDirectory();
  const timestamp = nowIso().replace(/[:.]/g, '-');
  const fileName = `isavecloud-snapshot-${timestamp}.json`;
  const sourceUri = `${cacheDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(sourceUri, JSON.stringify(payload, null, 2));

  return {
    sourceUri,
    path: `mobile-snapshots/${deviceId}/${fileName}`,
    displayName: fileName,
    mimeType: 'application/json',
  };
}

export async function uploadEncryptedObject(
  url: string,
  encryptedUri: string,
): Promise<void> {
  // One flaky moment on Wi-Fi must not sink a backup of hundreds of files: each object is retried (the store accepts the same signed upload again and only keeps a copy whose size and
  // SHA-256 match). A refused or expired link (403/404) is final, so it is not retried.
  let last = 'Backup upload failed.';
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await FileSystem.uploadAsync(url, encryptedUri, {
        httpMethod: 'PUT',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: {
          'Content-Type': 'application/octet-stream',
        },
      });
      if (response.status >= 200 && response.status < 300) return;
      let code = '';
      try { code = String(JSON.parse(response.body || '{}').code || ''); } catch { /* not JSON */ }
      last = `Backup upload failed with status ${response.status}${code ? ` (${code})` : ''}.`;
      if (response.status === 403 || response.status === 404 || response.status === 413) break;
    } catch (error) {
      last = `Backup upload failed: ${error instanceof Error ? error.message.slice(0, 120) : 'network error'}.`;
    }
    if (attempt < 4) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
  }
  throw new Error(last);
}

export async function prepareEncryptedBackupFile(input: {
  sourceUri: string;
  path: string;
  displayName: string;
  mimeType: string;
  snapshotKeyBase64: string;
  modifiedAt?: string;
}): Promise<EncryptedBackupFile> {
  const encrypted = await encryptFileForBackup(
    input.sourceUri,
    input.snapshotKeyBase64,
  );
  return {
    path: input.path,
    displayName: input.displayName,
    mimeType: input.mimeType,
    plaintextSizeBytes: encrypted.plaintextBytes,
    encryptedSizeBytes: encrypted.encryptedBytes,
    plaintextHash: encrypted.plaintextSha256,
    encryptedHash: encrypted.encryptedSha256,
    encryptionFormat: encrypted.format,
    encryptionChunkSize: encrypted.chunkSize,
    noncePrefixBase64: encrypted.noncePrefixBase64,
    encryptedUri: encrypted.encryptedUri,
    modifiedAt: input.modifiedAt,
  };
}

export async function decryptAndVerifyRestore(input: {
  encryptedUri: string;
  snapshotKeyBase64: string;
  expectedPlaintextHash: string;
}) {
  const restored = await decryptDownloadedFile(
    input.encryptedUri,
    input.snapshotKeyBase64,
  );
  if (
    restored.plaintextSha256.toLowerCase() !==
    input.expectedPlaintextHash.toLowerCase()
  ) {
    throw new Error('Restored plaintext integrity check failed.');
  }
  return restored;
}

export async function getBackupStorageUsage(token?: string) {
  return apiRequest('/storage/usage', {token, schema: storageUsageSchema});
}

export async function createBackupManifest(
  token: string,
  input: {
    deviceId: string;
    clientWrappedKey: string;
    files: EncryptedBackupFile[];
    /** The id of a backup the desktop already queued for this phone; the upload then completes that backup instead of creating a new one. */
    backupId?: string;
  },
) {
  requireFeature('backup');
  const backupId = input.backupId || Crypto.randomUUID();
  return apiRequest('/backups/upload-sessions', {
    method: 'POST',
    token,
    idempotencyKey: createIdempotencyKey(`backup:${backupId}`),
    body: {
      backupId,
      deviceId: input.deviceId,
      clientWrappedKey: input.clientWrappedKey,
      createdAt: new Date().toISOString(),
      files: input.files,
      state: 'draft',
    },
    schema: upload,
  });
}

export async function commitBackup(token: string, backupId: string) {
  requireFeature('backup');
  const result = await apiRequest(`/backups/${backupId}/commit`, {
    method: 'POST',
    token,
    idempotencyKey: createIdempotencyKey(`backup-commit:${backupId}`),
    body: {},
    schema: commit,
  });
  if (!result.integrityVerified) {
    throw new Error('Encrypted object verification did not pass.');
  }
  return result;
}

export async function runBackup(input: RunBackupInput): Promise<RunBackupResult> {
  requireFeature('backup');

  const token = String(input.token || '').trim();
  const deviceId = String(input.deviceId || '').trim();
  if (!token) {
    throw new Error('Sign in again before starting an encrypted backup.');
  }
  if (!deviceId) {
    throw new Error('Choose a verified registered device before starting backup.');
  }

  input.onProgress?.('Checking backup entitlement and storage quota...');
  const usage = await getBackupStorageUsage(token);
  if (usage.entitlementStatus !== 'ACTIVE') {
    throw new Error('An active backup entitlement is required for encrypted backups.');
  }
  if (usage.overQuota) {
    throw new Error('Backup quota is full. Free space or upgrade your plan before retrying.');
  }

  const cleanupUris = new Set<string>();
  const generatedFiles: EncryptedBackupFile[] = [];

  try {
    const snapshotKeyBase64 = await getOrCreateBackupKey();
    let encryptedFiles = Array.isArray(input.files) ? [...input.files] : [];

    if (encryptedFiles.length === 0) {
      input.onProgress?.('Preparing encrypted snapshot payload...');
      const source = await createSnapshotSource(deviceId, {
        backupVersion: 1,
        generatedAt: nowIso(),
        deviceId,
        platform: 'mobile',
        source: 'iSaveCloud-Mobile',
        payload: input.snapshotPayload || {},
      });
      cleanupUris.add(source.sourceUri);

      const encrypted = await prepareEncryptedBackupFile({
        sourceUri: source.sourceUri,
        path: source.path,
        displayName: source.displayName,
        mimeType: source.mimeType,
        snapshotKeyBase64,
        modifiedAt: nowIso(),
      });
      generatedFiles.push(encrypted);
      cleanupUris.add(encrypted.encryptedUri);
      encryptedFiles = [encrypted];
    }

    input.onProgress?.('Requesting signed upload session...');
    const uploadSession = await createBackupManifest(token, {
      deviceId,
      clientWrappedKey: await backupKeyFingerprint(snapshotKeyBase64),
      files: encryptedFiles,
    });

    const filesByPath = new Map(encryptedFiles.map(file => [file.path, file]));
    for (const entry of uploadSession.uploadUrls) {
      const localFile = filesByPath.get(entry.path);
      if (!localFile) {
        throw new Error(`Missing encrypted file for manifest path ${entry.path}.`);
      }

      input.onProgress?.(`Uploading ${localFile.displayName}...`);
      await uploadEncryptedObject(entry.url, localFile.encryptedUri);
    }

    input.onProgress?.('Verifying uploaded objects and committing backup...');
    await commitBackup(token, uploadSession.backupId);

    return {
      ok: true,
      backupId: uploadSession.backupId,
      fileCount: encryptedFiles.length,
    };
  } finally {
    await Promise.allSettled(
      [...cleanupUris].map(uri => deleteTemporaryBackupFile(uri)),
    );
    await Promise.allSettled(
      generatedFiles
        .map(file => file.encryptedUri)
        .map(uri => deleteTemporaryBackupFile(uri)),
    );
  }
}

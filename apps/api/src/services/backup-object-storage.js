const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const {getSignedUrl} = require('@aws-sdk/s3-request-presigner');
const local = require('./backup-local-storage');

function config() {
  const bucket = process.env.OBJECT_STORAGE_BUCKET || process.env.BACKUP_BUCKET;
  const region = process.env.OBJECT_STORAGE_REGION || process.env.AWS_REGION;
  if (!bucket || !region) {
    throw Object.assign(new Error('Encrypted backup object storage is not configured.'), {
      code: 'BACKUP_STORAGE_NOT_CONFIGURED',
    });
  }
  return {bucket, region};
}

function storageClient() {
  const {region} = config();
  const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY;
  const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_KEY;
  return new S3Client({
    region,
    endpoint: process.env.OBJECT_STORAGE_ENDPOINT || undefined,
    forcePathStyle:
      String(process.env.OBJECT_STORAGE_FORCE_PATH_STYLE || 'false').toLowerCase() === 'true',
    credentials:
      accessKeyId && secretAccessKey ? {accessKeyId, secretAccessKey} : undefined,
  });
}

async function createUploadUrl({objectKey, sizeBytes, ciphertextHash}) {
  if (local.enabled()) return local.createUploadUrl({objectKey, sizeBytes, ciphertextHash});
  const {bucket} = config();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: objectKey,
    ContentType: 'application/octet-stream',
    ContentLength: Number(sizeBytes),
    Metadata: {
      'ciphertext-sha256': ciphertextHash,
      encryption: 'AES-256-GCM-client-side',
    },
  });
  const expiresIn = Math.max(
    60,
    Math.min(3600, Number(process.env.BACKUP_UPLOAD_URL_TTL_SECONDS || 900)),
  );
  return {
    url: await getSignedUrl(storageClient(), command, {expiresIn}),
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  };
}

async function createDownloadUrl(objectKey) {
  if (local.enabled()) return local.createDownloadUrl(objectKey);
  const {bucket} = config();
  const expiresIn = Math.max(
    60,
    Math.min(3600, Number(process.env.RESTORE_DOWNLOAD_URL_TTL_SECONDS || 600)),
  );
  return {
    url: await getSignedUrl(
      storageClient(),
      new GetObjectCommand({Bucket: bucket, Key: objectKey}),
      {expiresIn},
    ),
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  };
}

async function verifyObject({objectKey, sizeBytes, ciphertextHash}) {
  if (local.enabled()) return local.verifyObject({objectKey, sizeBytes, ciphertextHash});
  const {bucket} = config();
  const result = await storageClient().send(
    new HeadObjectCommand({Bucket: bucket, Key: objectKey}),
  );
  return (
    Number(result.ContentLength) === Number(sizeBytes) &&
    result.Metadata?.['ciphertext-sha256'] === ciphertextHash
  );
}

async function deleteObject(objectKey) {
  if (local.enabled()) return local.deleteObject(objectKey);
  const {bucket} = config();
  await storageClient().send(new DeleteObjectCommand({Bucket: bucket, Key: objectKey}));
}

module.exports = {createDownloadUrl, createUploadUrl, deleteObject, verifyObject};

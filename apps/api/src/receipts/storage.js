'use strict';
/**
 * Private receipt storage. The exact original bytes are kept, encrypted at rest with the application's AES-256-GCM file
 * key (FILE_ENCRYPTION_KEY, lib/secure-file-storage.js). Clients never receive a storage key or a public URL: every read
 * goes through an owner-authorized API route.
 *
 *   RECEIPT_STORAGE_DRIVER=local (default)  files under RECEIPT_STORAGE_ROOT (default <cwd>/storage/receipts)
 *   RECEIPT_STORAGE_DRIVER=s3               a private bucket: RECEIPT_S3_BUCKET, with the region/endpoint/credentials of
 *                                            the existing object storage (OBJECT_STORAGE_* or the AWS credential chain).
 *                                            Objects are encrypted before upload and also request server-side encryption.
 */

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const {decryptFileContent, encryptFileContent} = require('../lib/secure-file-storage');

const KEY_PATTERN = /^receipts\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

function driver() {
  return String(process.env.RECEIPT_STORAGE_DRIVER || 'local').toLowerCase();
}

/** Randomized, never user-controlled. The user id is deliberately not part of the key. */
function makeStorageKey(receiptId) {
  return `receipts/${crypto.randomUUID()}/${receiptId}`;
}

function assertKey(key) {
  if (!KEY_PATTERN.test(String(key))) throw Object.assign(new Error('Invalid receipt storage key'), {code: 'RECEIPT_STORAGE_KEY'});
}

function localPath(key) {
  assertKey(key);
  const root = path.resolve(process.env.RECEIPT_STORAGE_ROOT || path.join(process.cwd(), 'storage', 'receipts'));
  const target = path.resolve(root, ...key.split('/').slice(1));
  if (!target.startsWith(root + path.sep)) throw Object.assign(new Error('Invalid receipt storage key'), {code: 'RECEIPT_STORAGE_KEY'});
  return target;
}

let s3Client = null;
function s3() {
  const bucket = process.env.RECEIPT_S3_BUCKET;
  if (!bucket) throw Object.assign(new Error('RECEIPT_S3_BUCKET is not configured.'), {code: 'RECEIPT_STORAGE_CONFIG'});
  if (!s3Client) {
    const {S3Client} = require('@aws-sdk/client-s3');
    const accessKeyId = process.env.OBJECT_STORAGE_ACCESS_KEY;
    const secretAccessKey = process.env.OBJECT_STORAGE_SECRET_KEY;
    s3Client = new S3Client({
      region: process.env.OBJECT_STORAGE_REGION || process.env.AWS_REGION || 'us-east-1',
      endpoint: process.env.OBJECT_STORAGE_ENDPOINT || process.env.S3_ENDPOINT || undefined,
      forcePathStyle: String(process.env.OBJECT_STORAGE_FORCE_PATH_STYLE || process.env.S3_FORCE_PATH_STYLE || 'false').toLowerCase() === 'true',
      credentials: accessKeyId && secretAccessKey ? {accessKeyId, secretAccessKey} : undefined,
    });
  }
  return {client: s3Client, bucket};
}

async function putReceipt({key, buffer}) {
  assertKey(key);
  const sealed = encryptFileContent(buffer); // throws SECURE_FILE_CONFIG when no key: never store plaintext
  if (driver() === 's3') {
    const {PutObjectCommand} = require('@aws-sdk/client-s3');
    const {client, bucket} = s3();
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: sealed, ContentType: 'application/octet-stream',
      ServerSideEncryption: 'AES256', Metadata: {purpose: 'private-user-receipt'},
    }));
    return;
  }
  const file = localPath(key);
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, sealed, {flag: 'wx', mode: 0o600}); // never overwrite an original
}

async function getReceipt(key) {
  assertKey(key);
  if (driver() === 's3') {
    const {GetObjectCommand} = require('@aws-sdk/client-s3');
    const {client, bucket} = s3();
    const object = await client.send(new GetObjectCommand({Bucket: bucket, Key: key}));
    const chunks = [];
    for await (const chunk of object.Body) chunks.push(Buffer.from(chunk));
    return decryptFileContent(Buffer.concat(chunks), {allowLegacyPlaintext: false});
  }
  return decryptFileContent(await fs.readFile(localPath(key)), {allowLegacyPlaintext: false});
}

async function deleteReceipt(key) {
  assertKey(key);
  if (driver() === 's3') {
    const {DeleteObjectCommand} = require('@aws-sdk/client-s3');
    const {client, bucket} = s3();
    await client.send(new DeleteObjectCommand({Bucket: bucket, Key: key}));
    return;
  }
  await fs.rm(localPath(key), {force: true});
  await fs.rmdir(path.dirname(localPath(key))).catch(() => {});
}

module.exports = {deleteReceipt, getReceipt, makeStorageKey, putReceipt};

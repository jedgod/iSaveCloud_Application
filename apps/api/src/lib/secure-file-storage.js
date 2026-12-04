const crypto = require('crypto');
const path = require('path');

const ENCRYPTION_MAGIC = Buffer.from('ISCFILE1', 'ascii');
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function encryptionKey() {
  const configured = String(process.env.FILE_ENCRYPTION_KEY || '').trim();
  if (!configured) {
    const error = new Error('Secure file encryption is not configured');
    error.code = 'SECURE_FILE_CONFIG';
    throw error;
  }

  const key = Buffer.from(configured, 'base64');
  if (
    key.length !== 32 ||
    key.toString('base64').replace(/=+$/, '') !== configured.replace(/=+$/, '')
  ) {
    const error = new Error('Secure file encryption is not configured correctly');
    error.code = 'SECURE_FILE_CONFIG';
    throw error;
  }
  return key;
}

function maxFileBytes() {
  const configured = Number(process.env.SECURE_FILE_MAX_BYTES || 15 * 1024 * 1024);
  return Number.isFinite(configured) && configured > 0 ? configured : 15 * 1024 * 1024;
}

function encryptFileContent(plaintext) {
  if (plaintext.length > maxFileBytes()) {
    const error = new Error('Secure file exceeds the maximum size');
    error.code = 'SECURE_FILE_TOO_LARGE';
    throw error;
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([ENCRYPTION_MAGIC, iv, authTag, ciphertext]);
}

function decryptFileContent(stored, {allowLegacyPlaintext = true} = {}) {
  const value = Buffer.from(stored);
  if (!value.subarray(0, ENCRYPTION_MAGIC.length).equals(ENCRYPTION_MAGIC)) {
    if (allowLegacyPlaintext) return value;
    throw new Error('Unsupported secure file format');
  }

  const minimumLength =
    ENCRYPTION_MAGIC.length + IV_BYTES + AUTH_TAG_BYTES;
  if (value.length < minimumLength) {
    throw new Error('Encrypted file is truncated');
  }

  const ivStart = ENCRYPTION_MAGIC.length;
  const tagStart = ivStart + IV_BYTES;
  const dataStart = tagStart + AUTH_TAG_BYTES;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    value.subarray(ivStart, tagStart),
  );
  decipher.setAuthTag(value.subarray(tagStart, dataStart));
  return Buffer.concat([
    decipher.update(value.subarray(dataStart)),
    decipher.final(),
  ]);
}

function resolveStoragePath(root, storageKey) {
  const absoluteRoot = path.resolve(root);
  const relative = String(storageKey || '').replace(/^secure-files[\\/]/, '');
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative === '.' ||
    relative === '..'
  ) {
    throw new Error('Invalid secure file storage key');
  }

  const resolved = path.resolve(absoluteRoot, relative);
  const relativeToRoot = path.relative(absoluteRoot, resolved);
  if (
    !relativeToRoot ||
    relativeToRoot === '..' ||
    relativeToRoot.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToRoot)
  ) {
    throw new Error('Invalid secure file storage key');
  }
  return resolved;
}

function safePreviewInputPath(workDir, fileName) {
  const normalizedName = String(fileName || '').replace(/\\/g, '/');
  const safeName = path.posix.basename(normalizedName);
  if (!safeName || safeName === '.' || safeName === '..') {
    throw new Error('Invalid file name');
  }
  const resolved = path.resolve(workDir, safeName);
  const relative = path.relative(path.resolve(workDir), resolved);
  if (!relative || relative.startsWith(`..${path.sep}`)) {
    throw new Error('Invalid file name');
  }
  return resolved;
}

module.exports = {
  maxFileBytes,
  decryptFileContent,
  encryptFileContent,
  resolveStoragePath,
  safePreviewInputPath,
};

const crypto = require('crypto');
const path = require('path');
const {
  decryptFileContent,
  encryptFileContent,
  resolveStoragePath,
  safePreviewInputPath,
} = require('../src/lib/secure-file-storage');

describe('secure file storage', () => {
  const originalKey = process.env.FILE_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.FILE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env.FILE_ENCRYPTION_KEY;
    else process.env.FILE_ENCRYPTION_KEY = originalKey;
  });

  test('stores authenticated ciphertext instead of plaintext', () => {
    const plaintext = Buffer.from('private ownership document');
    const encrypted = encryptFileContent(plaintext);

    expect(encrypted.subarray(0, 8).toString('ascii')).toBe('ISCFILE1');
    expect(encrypted.includes(plaintext)).toBe(false);
    expect(decryptFileContent(encrypted)).toEqual(plaintext);

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptFileContent(tampered)).toThrow();
  });

  test('rejects storage keys outside the secure root', () => {
    const root = path.resolve('storage', 'secure-files');
    expect(resolveStoragePath(root, 'secure-files/abcdef')).toBe(
      path.resolve(root, 'abcdef'),
    );
    expect(() =>
      resolveStoragePath(root, 'secure-files/../../outside.txt'),
    ).toThrow('Invalid secure file storage key');
    expect(() =>
      resolveStoragePath(root, path.resolve('outside.txt')),
    ).toThrow('Invalid secure file storage key');
  });

  test('normalizes preview filenames to the temporary directory', () => {
    const workDir = path.resolve('temporary-preview');
    const regular = safePreviewInputPath(workDir, 'statement.docx');
    const traversal = safePreviewInputPath(
      workDir,
      '..\\..\\outside\\statement.docx',
    );

    expect(path.dirname(regular)).toBe(workDir);
    expect(path.dirname(traversal)).toBe(workDir);
    expect(path.basename(traversal)).toBe('statement.docx');
  });
});

describe('secure file storage size cap', () => {
  const originalKey = process.env.FILE_ENCRYPTION_KEY;
  const originalMax = process.env.SECURE_FILE_MAX_BYTES;
  afterEach(() => {
    if (originalKey === undefined) delete process.env.FILE_ENCRYPTION_KEY;
    else process.env.FILE_ENCRYPTION_KEY = originalKey;
    if (originalMax === undefined) delete process.env.SECURE_FILE_MAX_BYTES;
    else process.env.SECURE_FILE_MAX_BYTES = originalMax;
  });

  test('the storage layer refuses to write more than the configured maximum', () => {
    process.env.FILE_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SECURE_FILE_MAX_BYTES = '10';
    expect(() => encryptFileContent(Buffer.alloc(10))).not.toThrow();
    expect(() => encryptFileContent(Buffer.alloc(11))).toThrow(
      expect.objectContaining({code: 'SECURE_FILE_TOO_LARGE'}),
    );
  });
});

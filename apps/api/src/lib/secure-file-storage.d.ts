export function encryptFileContent(plaintext: Buffer): Buffer;
export function decryptFileContent(
  stored: Buffer,
  options?: {allowLegacyPlaintext?: boolean},
): Buffer;
export function resolveStoragePath(root: string, storageKey: string): string;
export function safePreviewInputPath(workDir: string, fileName: string): string;
export function maxFileBytes(): number;

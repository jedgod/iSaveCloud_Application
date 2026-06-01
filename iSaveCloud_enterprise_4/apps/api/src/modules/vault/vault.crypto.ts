import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from "node:crypto";

const ITERATIONS = 100_000;
const KEY_LEN = 32;
const DIGEST = "sha256";

function deriveKey(secret: string, salt: Buffer): Buffer {
  return pbkdf2Sync(secret, salt, ITERATIONS, KEY_LEN, DIGEST);
}

export function encryptVaultValue(plainText: string, userSecret: string) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(userSecret, salt);

  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    salt: salt.toString("base64")
  };
}

export function decryptVaultValue(
  item: { ciphertext: string; iv: string; authTag: string; salt: string },
  userSecret: string
): string {
  const salt = Buffer.from(item.salt, "base64");
  const iv = Buffer.from(item.iv, "base64");
  const authTag = Buffer.from(item.authTag, "base64");
  const cipherText = Buffer.from(item.ciphertext, "base64");
  const key = deriveKey(userSecret, salt);

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  return decrypted.toString("utf8");
}

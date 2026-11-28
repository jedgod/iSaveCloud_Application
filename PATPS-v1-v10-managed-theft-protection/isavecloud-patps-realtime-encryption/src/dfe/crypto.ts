import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface KeyWrapper {
  wrapDataKey(tenantId: string, objectId: string, plaintextKey: Buffer): Promise<{ kid: string; wrappedKey: Buffer }>;
  unwrapDataKey(tenantId: string, objectId: string, kid: string, wrappedKey: Buffer): Promise<Buffer>;
}

export interface EncryptedObject {
  version: 1;
  algorithm: "AES-256-GCM";
  tenantId: string;
  objectId: string;
  kid: string;
  wrappedKey: string;
  nonce: string;
  authTag: string;
  ciphertext: Buffer;
}

/**
 * Application-managed file encryption. DEKs exist only in memory for the operation.
 * Production deployments should stream large objects and use KMS/HSM-backed wrapping.
 */
export class FileEncryptionService {
  constructor(private readonly keys: KeyWrapper) {}

  async encrypt(input: { tenantId: string; objectId: string; plaintext: Buffer }): Promise<EncryptedObject> {
    if (!input.tenantId || !input.objectId || !Buffer.isBuffer(input.plaintext))
      throw new Error("INVALID_ENCRYPTION_INPUT");
    const dek = randomBytes(32);
    const nonce = randomBytes(12);
    try {
      const cipher = createCipheriv("aes-256-gcm", dek, nonce);
      cipher.setAAD(Buffer.from(`${input.tenantId}:${input.objectId}:v1`, "utf8"));
      const ciphertext = Buffer.concat([cipher.update(input.plaintext), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const wrapped = await this.keys.wrapDataKey(input.tenantId, input.objectId, dek);
      return {
        version: 1, algorithm: "AES-256-GCM", tenantId: input.tenantId,
        objectId: input.objectId, kid: wrapped.kid, wrappedKey: wrapped.wrappedKey.toString("base64"),
        nonce: nonce.toString("base64"), authTag: authTag.toString("base64"), ciphertext
      };
    } finally { dek.fill(0); }
  }

  async decrypt(input: EncryptedObject): Promise<Buffer> {
    if (input.version !== 1 || input.algorithm !== "AES-256-GCM") throw new Error("UNSUPPORTED_CIPHERTEXT");
    const dek = await this.keys.unwrapDataKey(
      input.tenantId, input.objectId, input.kid, Buffer.from(input.wrappedKey, "base64")
    );
    if (dek.length !== 32) { dek.fill(0); throw new Error("INVALID_DATA_KEY"); }
    try {
      const decipher = createDecipheriv("aes-256-gcm", dek, Buffer.from(input.nonce, "base64"));
      decipher.setAAD(Buffer.from(`${input.tenantId}:${input.objectId}:v1`, "utf8"));
      decipher.setAuthTag(Buffer.from(input.authTag, "base64"));
      return Buffer.concat([decipher.update(input.ciphertext), decipher.final()]);
    } catch {
      throw new Error("CIPHERTEXT_AUTHENTICATION_FAILED");
    } finally { dek.fill(0); }
  }
}

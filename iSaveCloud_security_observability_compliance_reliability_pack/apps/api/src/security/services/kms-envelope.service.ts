import { Injectable } from '@nestjs/common';
import crypto from 'crypto';

export type Envelope = { keyId: string; encryptedDataKey: string; iv: string; tag: string; ciphertext: string };

@Injectable()
export class KmsEnvelopeService {
  private masterKey = crypto.createHash('sha256').update(process.env.LOCAL_DEV_KMS_MASTER_KEY ?? 'replace-with-kms').digest();

  async encryptForUser(userId: string, plaintext: Buffer): Promise<Envelope> {
    const dataKey = crypto.randomBytes(32);
    const encryptedDataKey = this.wrapDataKey(dataKey, userId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    dataKey.fill(0);
    return { keyId: `user/${userId}/active`, encryptedDataKey, iv: iv.toString('base64'), tag: tag.toString('base64'), ciphertext: ciphertext.toString('base64') };
  }

  async decryptForUser(userId: string, envelope: Envelope): Promise<Buffer> {
    const dataKey = this.unwrapDataKey(envelope.encryptedDataKey, userId);
    const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]);
    dataKey.fill(0);
    return plaintext;
  }

  private wrapDataKey(dataKey: Buffer, aad: string) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    cipher.setAAD(Buffer.from(aad));
    const encrypted = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }

  private unwrapDataKey(payload: string, aad: string) {
    const raw = Buffer.from(payload, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }
}

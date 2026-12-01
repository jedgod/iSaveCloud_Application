import {Inject, Injectable} from '@nestjs/common';
import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'crypto';
import {SECRET_PROVIDER, SecretProvider} from '../secrets/secret-provider';

/**
 * AES-256-GCM envelope for values that must be stored but are sensitive (APNs push token, PushMagic, unlock token).
 * Format: v1.<keyId>.<iv>.<ciphertext>.<tag>  (base64url). The key comes from MDM_DATA_KEY_REF (a secret reference, normally a KMS-protected
 * secret); keyId is a short fingerprint so a rotated key can be recognised, and MDM_DATA_KEY_REF_PREVIOUS keeps old rows readable during rotation.
 */
@Injectable()
export class SecretCipher {
  constructor(@Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider) {}

  async encrypt(plaintext: string): Promise<string> {
    const {key, id} = await this.key(process.env.MDM_DATA_KEY_REF);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return ['v1', id, iv.toString('base64url'), ct.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
  }

  async decrypt(envelope: string): Promise<string> {
    const [version, id, iv, ct, tag] = envelope.split('.');
    if (version !== 'v1' || !id || !iv || !ct || !tag) throw new Error('Unrecognised ciphertext');
    for (const ref of [process.env.MDM_DATA_KEY_REF, process.env.MDM_DATA_KEY_REF_PREVIOUS]) {
      if (!ref) continue;
      const candidate = await this.key(ref);
      if (candidate.id !== id) continue;
      const decipher = createDecipheriv('aes-256-gcm', candidate.key, Buffer.from(iv, 'base64url'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
    }
    throw new Error('No data key matches this ciphertext');
  }

  private async key(ref?: string): Promise<{key: Buffer; id: string}> {
    if (!ref) throw new Error('MDM_DATA_KEY_REF is not configured');
    const raw = await this.secrets.resolve(ref);
    // Accept a 32-byte raw key or its base64/hex text form; derive nothing from weak input.
    const text = raw.toString('utf8').trim();
    const key = raw.length === 32 ? raw : /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
    if (key.length !== 32) throw new Error('The data key must be 32 bytes');
    return {key, id: createHash('sha256').update(key).digest('base64url').slice(0, 8)};
  }
}

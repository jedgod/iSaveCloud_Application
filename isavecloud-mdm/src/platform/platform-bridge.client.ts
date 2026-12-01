import {Inject, Injectable} from '@nestjs/common';
import {createHash, createHmac, randomBytes} from 'crypto';
import {SECRET_PROVIDER, SecretProvider} from '../common/secrets/secret-provider';

/**
 * Service-to-service calls into the iSaveCloud API. Authenticated with an HMAC over timestamp + nonce + body digest (the API rejects stale
 * timestamps and reused nonces), never with a user token and never trusting a tenant id that came from a browser.
 */
export function signBridgeRequest(secret: Buffer | string, body: string, timestamp = Date.now(), nonce = randomBytes(16).toString('hex')) {
  const digest = createHash('sha256').update(body).digest('hex');
  const signature = createHmac('sha256', secret).update(`${timestamp}.${nonce}.${digest}`).digest('hex');
  return {'x-mdm-timestamp': String(timestamp), 'x-mdm-nonce': nonce, 'x-mdm-signature': signature};
}

export interface PlatformBridge {
  send(topic: string, payload: Record<string, unknown>): Promise<void>;
}
export const PLATFORM_BRIDGE = Symbol('PLATFORM_BRIDGE');

@Injectable()
export class HttpPlatformBridge implements PlatformBridge {
  constructor(@Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider) {}

  async send(topic: string, payload: Record<string, unknown>): Promise<void> {
    const base = process.env.PLATFORM_INTERNAL_API_URL;
    const ref = process.env.PLATFORM_SERVICE_TOKEN_SECRET_REF;
    if (!base || !ref) throw new Error('Platform bridge is not configured');
    const body = JSON.stringify({topic, payload});
    const secret = await this.secrets.resolve(ref);
    const response = await fetch(`${base.replace(/\/$/, '')}/api/internal/mdm/events`, {
      method: 'POST', headers: {'content-type': 'application/json', ...signBridgeRequest(secret.toString('utf8').trim(), body)}, body, signal: AbortSignal.timeout(10_000),
    });
    // 2xx = the platform has durably recorded it (it de-duplicates by commandUuid/dedupe key). Anything else is retried with backoff.
    if (!response.ok) throw new Error(`Platform rejected event: HTTP ${response.status}`);
  }
}

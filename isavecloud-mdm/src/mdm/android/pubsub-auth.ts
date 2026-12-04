import {Injectable, UnauthorizedException} from '@nestjs/common';
import {createRemoteJWKSet, jwtVerify} from 'jose';

export interface PushVerifier {
  verify(authorizationHeader: string | undefined): Promise<void>;
}
export const PUBSUB_VERIFIER = Symbol('PUBSUB_VERIFIER');

/**
 * Pub/Sub push subscriptions authenticate with a Google-signed OIDC token. Accept only a token that is signed by Google, issued for THIS endpoint
 * (audience), minted for the subscription's service account, and not expired. Without all of that anyone could post fake device events.
 */
@Injectable()
export class GooglePushVerifier implements PushVerifier {
  private readonly jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

  async verify(header: string | undefined): Promise<void> {
    const audience = process.env.PUBSUB_PUSH_AUDIENCE;
    const serviceAccount = process.env.PUBSUB_PUSH_SERVICE_ACCOUNT;
    if (!audience || !serviceAccount) throw new UnauthorizedException('Pub/Sub push authentication is not configured');
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing push token');
    try {
      const {payload} = await jwtVerify(header.slice(7), this.jwks, {issuer: ['https://accounts.google.com', 'accounts.google.com'], audience});
      if (payload['email'] !== serviceAccount || payload['email_verified'] !== true) throw new Error('wrong principal');
    } catch {
      throw new UnauthorizedException('Invalid push token');
    }
  }
}

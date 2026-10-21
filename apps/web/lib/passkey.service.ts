import {startAuthentication, startRegistration} from '@simplewebauthn/browser';
import {liveRequest} from './live-api-client';

type PasskeyRegistrationOptions = Record<string, unknown> & {challenge: string};

export async function registerPasskey(friendlyName: string): Promise<{verified: boolean}> {
  const options = await liveRequest<PasskeyRegistrationOptions>('/auth/passkeys/register/options', {
    method: 'POST',
  });

  const registrationResponse = await startRegistration({optionsJSON: options as never});

  return liveRequest<{verified: boolean}>('/auth/passkeys/register/verify', {
    method: 'POST',
    body: JSON.stringify({
      ...registrationResponse,
      challenge: options.challenge,
      friendlyName,
    }),
  });
}

export async function loginWithPasskey(email: string): Promise<Record<string, unknown>> {
  const {userId, options} = await liveRequest<{userId?: string; options: PasskeyRegistrationOptions}>(
    '/auth/passkeys/authenticate/options',
    {
      method: 'POST',
      body: JSON.stringify({email}),
    },
  );

  if (!userId) {
    throw new Error('No passkey is registered for this account.');
  }

  const authenticationResponse = await startAuthentication({optionsJSON: options as never});

  return liveRequest('/auth/passkeys/authenticate/verify', {
    method: 'POST',
    body: JSON.stringify({
      userId,
      challenge: options.challenge,
      authenticationResponse,
    }),
  });
}

export type Passkey = {
  id: string;
  friendly_name: string | null;
  device_type: string | null;
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
};

export async function listPasskeys(): Promise<Passkey[]> {
  return liveRequest<Passkey[]>('/auth/passkeys');
}

export async function removePasskey(passkeyId: string): Promise<void> {
  await liveRequest(`/auth/passkeys/${passkeyId}`, {method: 'DELETE'});
}

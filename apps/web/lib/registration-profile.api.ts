import type {RegistrationProfile, UpdateRegistrationProfileInput} from '@isavecloud/shared-contracts';
import {liveRequest} from './live-api-client';

export function getRegistrationProfile(): Promise<RegistrationProfile> {
  return liveRequest('/account/registration-profile');
}

export function updateRegistrationProfile(input: UpdateRegistrationProfileInput): Promise<RegistrationProfile> {
  return liveRequest('/account/registration-profile', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}
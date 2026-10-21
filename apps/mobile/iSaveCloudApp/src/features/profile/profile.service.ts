import type {
  RegistrationProfile,
  UpdateRegistrationProfileInput,
} from '@isavecloud/shared-contracts';
import {apiRequest} from '../../services/api';

export function getRegistrationProfile(token: string): Promise<RegistrationProfile> {
  return apiRequest('/account/registration-profile', {token});
}

export function updateRegistrationProfile(
  token: string,
  input: UpdateRegistrationProfileInput,
): Promise<RegistrationProfile> {
  return apiRequest('/account/registration-profile', {body: input, method: 'PATCH', token});
}
import {apiRequest} from '../../services/api';

export type MfaStatus = {
  enabled: boolean;
  method: 'TOTP';
  enrolledAt: string | null;
  lastVerifiedAt: string | null;
  remainingRecoveryCodes: number;
};

export type MfaEnrollStart = {otpauthUrl: string; qrDataUrl: string; manualKey: string};

export async function getMfaStatus(token: string): Promise<MfaStatus> {
  return apiRequest('/auth/mfa/status', {token});
}

export async function startMfaEnrollment(token: string, password: string): Promise<MfaEnrollStart> {
  return apiRequest('/auth/mfa/enroll/start', {body: {password}, method: 'POST', token});
}

export async function confirmMfaEnrollment(token: string, code: string): Promise<{recoveryCodes: string[]}> {
  return apiRequest('/auth/mfa/enroll/confirm', {body: {code}, method: 'POST', token});
}

/**
 * Requires a session that recently completed password or MFA step-up
 * (within STEP_UP_MAX_AGE_SECONDS); the server returns 403 STEP_UP_REQUIRED
 * otherwise. Also requires the current 6-digit authenticator code.
 */
export async function regenerateRecoveryCodes(token: string, code: string): Promise<{recoveryCodes: string[]}> {
  return apiRequest('/auth/mfa/recovery-codes/regenerate', {body: {code}, method: 'POST', token});
}

/** Requires the same recent step-up as regenerateRecoveryCodes. */
export async function disableMfa(token: string, code: string): Promise<void> {
  await apiRequest('/auth/mfa/disable', {method: 'POST', token, body: {code}});
}

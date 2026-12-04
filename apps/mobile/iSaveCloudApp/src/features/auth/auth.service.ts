import {clearDeviceImageCache} from '../../services/deviceImage.service';
import {clearOwnershipProofFiles} from '../../services/ownershipProofFiles.service';
import {clearTriggerHistory} from '../recovery/triggerHistory.service';
import {z} from 'zod';
import {buildRegistrationPayload} from '@isavecloud/shared';
import {tokenVault} from '../../security/tokenVault';
import {apiRequest} from '../../services/api';
import {cookieLogoutRequest, csrf, isCookieSessionMode} from '../../security/webSessionMode';
import {Platform} from 'react-native';
import {clearOfflineQueue} from '../../offline/syncQueue';
import type {AuthSession} from './types';
import type {CreateAccountFormValues} from './validation/auth.schemas';

type AuthPayload = {email: string; password: string; fullName?: string};

const authResponse = z
  .object({
    token: z.string().optional(),
    accessToken: z.string().optional(),
    refreshToken: z.string().optional(),
    sessionId: z.string().optional(),
    accessTokenExpiresAt: z.string().optional(),
    refreshTokenExpiresAt: z.string().optional(),
    user: z.object({email: z.string().email()}).passthrough(),
  })
  .passthrough();

const loginResponse = z.union([
  z.object({
    requiresMfa: z.literal(true),
    challengeToken: z.string(),
    challengeExpiresInSeconds: z.number(),
    allowedMethods: z.array(z.enum(['TOTP', 'RECOVERY_CODE', 'PUSH_APPROVAL'])),
    pushChallengeId: z.string().optional(),
  }),
  authResponse.extend({requiresMfa: z.literal(false).optional()}),
]);

export type MfaMethod = 'TOTP' | 'RECOVERY_CODE' | 'PUSH_APPROVAL';

export type LoginResult =
  | {
      requiresMfa: true;
      challengeToken: string;
      challengeExpiresInSeconds: number;
      allowedMethods: MfaMethod[];
      pushChallengeId?: string;
    }
  | {requiresMfa: false; session: AuthSession};

const registerResponse = z
  .object({
    ok: z.boolean().optional(),
    message: z.string().optional(),
    verificationUrl: z.string().optional(),
    user: z.object({email: z.string().email()}).passthrough(),
  })
  .passthrough();

function normalizeSession(data: z.infer<typeof authResponse>): AuthSession {
  const token = String(data.token || data.accessToken || '');
  const user = data.user as Record<string, unknown>;
  if (!token || !user.email) throw new Error('Sign in succeeded, but the server returned an invalid session.');
  return {
    token,
    accessToken: String(data.accessToken || token),
    refreshToken: data.refreshToken,
    sessionId: data.sessionId,
    accessTokenExpiresAt: data.accessTokenExpiresAt,
    refreshTokenExpiresAt: data.refreshTokenExpiresAt,
    userId: String(user.id || user.userId || ''),
    role: String(user.role || 'user'),
    user: {
      id: String(user.id || user.userId || ''),
      userId: user.userId ? String(user.userId) : undefined,
      name: String(user.name || user.fullName || user.email),
      fullName: user.fullName ? String(user.fullName) : undefined,
      email: String(user.email),
      role: String(user.role || 'user'),
      planId: user.planId ? String(user.planId) : undefined,
      tier: user.tier ? String(user.tier) : undefined,
      planName: user.planName ? String(user.planName) : undefined,
      subscriptionStatus: user.subscriptionStatus ? String(user.subscriptionStatus) : undefined,
      limits: user.limits as AuthSession['user']['limits'],
    },
  };
}

export type RegisterResult = {
  message: string;
  verificationToken?: string;
  email: string;
};

function extractToken(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/[?&]token=([^&]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

export async function login(payload: AuthPayload): Promise<LoginResult> {
  const result = await apiRequest('/auth/login', {
    body: payload as Record<string, unknown>,
    method: 'POST',
    schema: loginResponse,
  });

  if (result.requiresMfa) {
    return {
      requiresMfa: true,
      challengeToken: result.challengeToken,
      challengeExpiresInSeconds: result.challengeExpiresInSeconds,
      allowedMethods: result.allowedMethods,
      pushChallengeId: result.pushChallengeId,
    };
  }

  return {requiresMfa: false, session: normalizeSession(result)};
}

export async function register(input: CreateAccountFormValues): Promise<RegisterResult> {
  const result = await apiRequest('/auth/register', {
    body: buildRegistrationPayload(input),
    method: 'POST',
    schema: registerResponse,
  });

  return {
    message: result.message || 'Account created. Verify your email to continue.',
    verificationToken: extractToken(result.verificationUrl),
    email: input.email,
  };
}

export async function verifyEmailToken(token: string): Promise<void> {
  await apiRequest(`/auth/verify-email?token=${encodeURIComponent(token)}`, {method: 'GET'});
}

export async function resendVerification(email: string): Promise<RegisterResult> {
  const result = await apiRequest<{message?: string; verificationUrl?: string}>('/auth/resend-verification', {
    body: {email},
    method: 'POST',
  });

  return {
    message: result.message || 'A new verification link was issued.',
    verificationToken: extractToken(result.verificationUrl),
    email,
  };
}

export async function requestPasswordReset(email: string): Promise<{message: string; resetToken?: string}> {
  const result = await apiRequest<{message?: string; resetUrl?: string}>('/auth/forgot-password', {
    body: {email},
    method: 'POST',
  });

  return {
    message: result.message || 'If that email exists, a reset link has been sent.',
    resetToken: extractToken(result.resetUrl),
  };
}

export async function resetPassword(input: {token: string; password: string}): Promise<void> {
  await apiRequest('/auth/reset-password', {
    body: {token: input.token, password: input.password},
    method: 'POST',
  });
}

export async function verifyMfa(input: {challengeToken: string; code: string}): Promise<AuthSession> {
  return normalizeSession(
    await apiRequest('/auth/mfa/verify', {body: input, method: 'POST', retryAfterRefresh: false, schema: authResponse}),
  );
}

export type PushMfaPollResult =
  | {status: 'PENDING' | 'DENIED' | 'EXPIRED' | 'NOT_FOUND'}
  | {status: 'APPROVED'; session: AuthSession | null};

/**
 * Polled by the unauthenticated requesting device while it waits for
 * approval on another trusted device. The server issues a session on the
 * first poll that observes APPROVED; later polls just confirm the status.
 */
export async function checkPushMfaApproval(challengeId: string, challengeToken: string): Promise<PushMfaPollResult> {
  const result = await apiRequest<Record<string, unknown>>(`/auth/push-mfa/challenge/${challengeId}/status`, {
    retryAfterRefresh: false,
    extraHeaders: {'X-Push-Challenge-Token': challengeToken},
  });

  if (result.status !== 'APPROVED') {
    return {status: result.status as 'PENDING' | 'DENIED' | 'EXPIRED' | 'NOT_FOUND'};
  }

  if (!result.accessToken) {
    return {status: 'APPROVED', session: null};
  }

  return {status: 'APPROVED', session: normalizeSession(result as z.infer<typeof authResponse>)};
}

/**
 * Refreshes the current session's step-up recency (server-side
 * last_step_up_at) without issuing new tokens. Call this after the server
 * rejects a sensitive action (disabling MFA, regenerating recovery codes)
 * with 403 STEP_UP_REQUIRED, then retry the original action.
 */
export async function reauthenticate(token: string, password: string, mfaCode?: string): Promise<void> {
  await apiRequest('/auth/reauthenticate', {body: mfaCode ? {password, mfaCode} : {password}, method: 'POST', token});
}

export async function logout(): Promise<void> {
  const session = await tokenVault.load();
  const cookieRequest = isCookieSessionMode(Platform.OS, typeof window !== 'undefined') ? cookieLogoutRequest() : null;
  // Clear local credentials before network revocation so a delayed logout cannot erase a newer sign-in.
  csrf.clear();
  clearDeviceImageCache(); // R8.4: catalog images are held in memory only; they do not outlive the session
  clearOwnershipProofFiles(); // R8.5: locally cached ownership-proof copies never outlive the session (server evidence is untouched)
  clearTriggerHistory(); // the Device Triggers table kept on this phone belongs to the account that signed out
	await clearOfflineQueue().catch(() => undefined); // offline location/audit data must not replay under a later account
  await tokenVault.clear();
  try {
    if (cookieRequest) {
      // Browser: the refresh token is an HttpOnly cookie. The server revokes the session and clears the cookie; CSRF token required.
      const request = cookieRequest;
      await apiRequest(request.path, {method: 'POST', body: {}, extraHeaders: request.headers, retryAfterRefresh: false});
    } else if (session)
      await apiRequest('/auth/logout', {
        method: 'POST',
        token: session.accessToken,
        body: {sessionId: session.sessionId, refreshToken: session.refreshToken},
        retryAfterRefresh: false,
      });
  } catch {
    // Best-effort server revocation; local session is cleared regardless.
  }
}

// Pure helpers for the second step of web sign-in (no React, no network) so they can be unit tested.

export type MfaChallenge = {
  challengeToken: string;
  expiresInSeconds: number;
  allowedMethods: string[];
};

/** Returns the challenge when the API answered "second factor required", otherwise null. */
export function readMfaChallenge(payload: unknown): MfaChallenge | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as Record<string, unknown>;
  if (body.requiresMfa !== true) return null;
  const challengeToken = typeof body.challengeToken === 'string' ? body.challengeToken : '';
  if (!challengeToken) return null;
  return {
    challengeToken,
    expiresInSeconds: Number(body.challengeExpiresInSeconds) > 0 ? Number(body.challengeExpiresInSeconds) : 300,
    allowedMethods: Array.isArray(body.allowedMethods) ? body.allowedMethods.map(String) : [],
  };
}

/** A 6-digit authenticator code is sent as digits only; a recovery code keeps its letters and dashes (uppercased). */
export function normalizeMfaCode(raw: string): string {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/[\s-]/g, '');
  if (/^\d{6}$/.test(digits)) return digits;
  return trimmed.replace(/\s+/g, '').toUpperCase();
}

export function isPlausibleMfaCode(code: string): boolean {
  if (/^\d{6}$/.test(code)) return true;
  // recovery codes: groups of 4-6 letters/digits separated by dashes, or a long unbroken code
  return /^[A-Z0-9]{4,6}(-[A-Z0-9]{4,6}){1,4}$/.test(code) || /^[A-Z0-9]{10,}$/.test(code.replace(/-/g, ''));
}

export class MfaRequiredError extends Error {
  readonly challenge: MfaChallenge;
  constructor(challenge: MfaChallenge) {
    super('A verification code is required to finish signing in.');
    this.name = 'MfaRequiredError';
    this.challenge = challenge;
  }
}

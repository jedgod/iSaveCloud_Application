/**
 * Step-up aware fetch. Pure logic (no React, no DOM) so it can be tested directly.
 *
 * Only an explicit refusal from the server triggers the flow: `403 {code: 'STEP_UP_REQUIRED' | 'MFA_STEP_UP_REQUIRED'}` from
 * a same-origin `/api/*` request (never `/api/auth/*`). The server rejected that request BEFORE running it, so retrying cannot
 * duplicate an action, and the retry happens at most once; the server re-validates the refreshed step-up state itself.
 * Concurrent refusals share a single prompt.
 */
export type StepUpAnswer = {password: string; mfaCode: string} | null;

export type StepUpFetchOptions = {
  nativeFetch: typeof fetch;
  /** Ask the user for credentials; resolve null if they cancel. `needsMfa` is decided by the server's refusal code. */
  ask: (needsMfa: boolean, previousError: string) => Promise<StepUpAnswer>;
  origin: string;
  maxAttempts?: number;
};

const STEP_UP_CODES = new Set(['STEP_UP_REQUIRED', 'MFA_STEP_UP_REQUIRED']);

async function codeOf(response: Response): Promise<string> {
  try {
    const body = await response.clone().json();
    return typeof body?.code === 'string' ? body.code : '';
  } catch {
    return '';
  }
}

export function createStepUpFetch({nativeFetch, ask, origin, maxAttempts = 3}: StepUpFetchOptions): typeof fetch {
  let inFlight: Promise<boolean> | null = null;

  async function stepUp(needsMfaInitially: boolean): Promise<boolean> {
    let needsMfa = needsMfaInitially;
    let previousError = '';
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const answer = await ask(needsMfa, previousError);
      if (!answer) return false; // cancelled: nothing is sent and nothing is retried
      const response = await nativeFetch('/api/auth/reauthenticate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password: answer.password, ...(answer.mfaCode ? {mfaCode: answer.mfaCode} : {})}),
        cache: 'no-store',
      });
      if (response.ok) return true;
      if ((await codeOf(response)) === 'MFA_REQUIRED') {
        needsMfa = true;
        previousError = 'Enter the code from your authenticator app.';
      } else {
        previousError = response.status === 401 || response.status === 403 ? 'Incorrect password or code.' : 'Could not confirm. Try again.';
      }
    }
    return false;
  }

  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await nativeFetch(input, init);
    if (response.status !== 403) return response;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    const sameOriginApi = url.startsWith('/api/') || url.startsWith(`${origin}/api/`);
    if (!sameOriginApi || url.includes('/api/auth/')) return response;
    const code = await codeOf(response);
    if (!STEP_UP_CODES.has(code)) return response;

    inFlight = inFlight || stepUp(code === 'MFA_STEP_UP_REQUIRED').finally(() => {
      inFlight = null;
    });
    const confirmed = await inFlight;
    return confirmed ? nativeFetch(input, init) : response; // exactly one retry, whatever it returns
  };
}

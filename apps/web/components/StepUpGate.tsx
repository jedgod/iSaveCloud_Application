'use client';

import {useEffect, useRef, useState} from 'react';

type Answer = {password: string; mfaCode: string} | null;
type Pending = {resolve: (answer: Answer) => void; needsMfa: boolean};

const STEP_UP_CODES = new Set(['STEP_UP_REQUIRED', 'MFA_STEP_UP_REQUIRED']);

/**
 * Handles a refused destructive request: `403 {code: 'STEP_UP_REQUIRED' | 'MFA_STEP_UP_REQUIRED'}` from `/api/*`.
 * The server decides the policy from the account's real state; this component only collects what it asks for:
 *  - STEP_UP_REQUIRED: password
 *  - MFA_STEP_UP_REQUIRED (account has MFA): password AND current authenticator code
 * The session is refreshed through POST /api/auth/reauthenticate and the original request is retried ONCE. The server
 * rejected the original request before running it, so the retry cannot duplicate an action, and the server re-checks the
 * refreshed step-up state on the retry. Secrets live only in component state for the duration of the call.
 */
export default function StepUpGate() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState('');
  const original = useRef<typeof fetch | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || original.current) return undefined;
    const nativeFetch = window.fetch.bind(window);
    original.current = nativeFetch;

    const ask = (needsMfa: boolean) =>
      new Promise<Answer>(resolve => {
        setPassword('');
        setMfaCode('');
        setPending({resolve, needsMfa});
      });

    async function stepUp(needsMfa: boolean): Promise<boolean> {
      setError('');
      let mfaRequired = needsMfa;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const answer = await ask(mfaRequired);
        setPending(null);
        if (!answer) return false;
        const response = await nativeFetch('/api/auth/reauthenticate', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({password: answer.password, ...(answer.mfaCode ? {mfaCode: answer.mfaCode} : {})}),
          cache: 'no-store',
        });
        if (response.ok) return true;
        let code = '';
        try {
          code = (await response.clone().json())?.code || '';
        } catch {
          code = '';
        }
        if (code === 'MFA_REQUIRED') {
          mfaRequired = true;
          setError('Enter the code from your authenticator app.');
        } else {
          setError(response.status === 401 || response.status === 403 ? 'Incorrect password or code.' : 'Could not confirm. Try again.');
        }
      }
      return false;
    }

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await nativeFetch(input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      const sameOriginApi = url.startsWith('/api/') || url.startsWith(`${window.location.origin}/api/`);
      if (response.status !== 403 || !sameOriginApi || url.includes('/api/auth/')) return response;
      let code = '';
      try {
        code = (await response.clone().json())?.code || '';
      } catch {
        return response;
      }
      // Only an explicit step-up refusal triggers the prompt and the single retry; nothing else is ever replayed.
      if (!STEP_UP_CODES.has(code)) return response;
      inFlight.current = inFlight.current || stepUp(code === 'MFA_STEP_UP_REQUIRED').finally(() => (inFlight.current = null));
      const confirmed = await inFlight.current;
      return confirmed ? nativeFetch(input, init) : response;
    };

    return () => {
      if (original.current) window.fetch = original.current;
      original.current = null;
    };
  }, []);

  if (!pending) return null;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="stepup-title" style={{position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'grid', placeItems: 'center', zIndex: 2147483000}}>
      <form
        onSubmit={event => {
          event.preventDefault();
          pending.resolve({password, mfaCode: pending.needsMfa ? mfaCode.replace(/\s/g, '') : ''});
        }}
        style={{background: '#14181f', color: '#f2f4f8', padding: 24, borderRadius: 12, width: 'min(92vw, 380px)', display: 'grid', gap: 12}}
      >
        <h2 id="stepup-title" style={{margin: 0, fontSize: 18}}>Confirm it is you</h2>
        <p style={{margin: 0, fontSize: 14, opacity: 0.85}}>
          This action needs a recent verification. {pending.needsMfa ? 'Enter your password and the code from your authenticator app.' : 'Enter your password to continue.'}
        </p>
        <input
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={event => setPassword(event.target.value)}
          aria-label="Password"
          style={{padding: 10, borderRadius: 8, border: '1px solid #3a4352', background: '#0d1016', color: 'inherit'}}
        />
        {pending.needsMfa ? (
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            value={mfaCode}
            onChange={event => setMfaCode(event.target.value)}
            aria-label="Authenticator code"
            placeholder="6-digit code"
            style={{padding: 10, borderRadius: 8, border: '1px solid #3a4352', background: '#0d1016', color: 'inherit'}}
          />
        ) : null}
        {error ? (
          <div role="alert" style={{color: '#ff8a8a', fontSize: 13}}>
            {error}
          </div>
        ) : null}
        <div style={{display: 'flex', gap: 8, justifyContent: 'flex-end'}}>
          <button type="button" onClick={() => pending.resolve(null)} style={{padding: '8px 14px'}}>
            Cancel
          </button>
          <button type="submit" style={{padding: '8px 14px'}}>
            Continue
          </button>
        </div>
      </form>
    </div>
  );
}

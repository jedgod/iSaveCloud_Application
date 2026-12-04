'use client';

import {useEffect, useRef, useState} from 'react';
import {createStepUpFetch, type StepUpAnswer} from '@/lib/step-up-fetch';

type Pending = {resolve: (answer: StepUpAnswer) => void; needsMfa: boolean};

/**
 * Prompt for destructive actions the server refuses with STEP_UP_REQUIRED / MFA_STEP_UP_REQUIRED. The retry rules live in
 * lib/step-up-fetch.ts (tested); this component only renders the dialog. Secrets live in component state for the duration of
 * the call and are never stored.
 */
export default function StepUpGate() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState('');
  const installed = useRef<typeof fetch | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || installed.current) return undefined;
    const nativeFetch = window.fetch.bind(window);
    installed.current = nativeFetch;

    window.fetch = createStepUpFetch({
      nativeFetch,
      origin: window.location.origin,
      ask: (needsMfa, previousError) =>
        new Promise<StepUpAnswer>(resolve => {
          setPassword('');
          setMfaCode('');
          setError(previousError);
          setPending({
            needsMfa,
            resolve: answer => {
              setPending(null);
              resolve(answer);
            },
          });
        }),
    });

    return () => {
      if (installed.current) window.fetch = installed.current;
      installed.current = null;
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

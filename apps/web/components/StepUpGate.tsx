'use client';

import {useEffect, useRef, useState} from 'react';

type Pending = {resolve: (password: string | null) => void};

/**
 * Handles `403 {code: 'STEP_UP_REQUIRED'}` from destructive API routes (wipe/remove device, delete or share files, restore or
 * delete backups, create share links). The user confirms their password, the session is refreshed through
 * POST /api/auth/reauthenticate, and the original request is retried once. The password is held only in component
 * state for the duration of the request and is never stored.
 */
export default function StepUpGate() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const original = useRef<typeof fetch | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || original.current) return undefined;
    const nativeFetch = window.fetch.bind(window);
    original.current = nativeFetch;

    const askForPassword = () =>
      new Promise<string | null>(resolve => {
        setPassword('');
        setPending({resolve});
      });

    async function stepUp(): Promise<boolean> {
      setError('');
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const value = await askForPassword();
        setPending(null);
        if (!value) return false;
        const response = await nativeFetch('/api/auth/reauthenticate', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({password: value}),
          cache: 'no-store',
        });
        if (response.ok) return true;
        setError(response.status === 401 || response.status === 403 ? 'Incorrect password.' : 'Could not confirm your password. Try again.');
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
      if (code !== 'STEP_UP_REQUIRED') return response;
      inFlight.current = inFlight.current || stepUp().finally(() => (inFlight.current = null));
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
          pending.resolve(password);
        }}
        style={{background: '#14181f', color: '#f2f4f8', padding: 24, borderRadius: 12, width: 'min(92vw, 380px)', display: 'grid', gap: 12}}
      >
        <h2 id="stepup-title" style={{margin: 0, fontSize: 18}}>Confirm it is you</h2>
        <p style={{margin: 0, fontSize: 14, opacity: 0.85}}>This action needs a recent sign-in. Enter your password to continue.</p>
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
        {error ? <div role="alert" style={{color: '#ff8a8a', fontSize: 13}}>{error}</div> : null}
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

'use client';

import Link from 'next/link';
import {useSearchParams} from 'next/navigation';
import {useEffect, useState, type FormEvent} from 'react';

export function PasswordRecoveryForm({mode}: {mode: 'request' | 'reset'}) {
  const params = useSearchParams();
  const [token] = useState(() => params.get('token') || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const reset = mode === 'reset';
  const invalid = reset && !/^[a-f0-9]{64}$/.test(token);

  useEffect(() => {
    // Keep the bearer secret out of copied addresses and subsequent referrers.
    if (reset && params.has('token'))
      window.history.replaceState(null, '', '/reset-password');
  }, [reset, params]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || invalid) return;
    setError('');
    if (reset && password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    if (
      reset &&
      (password.length < 12 ||
        password.length > 128 ||
        !/[A-Z]/.test(password) ||
        !/[a-z]/.test(password) ||
        !/[0-9]/.test(password) ||
        !/[^A-Za-z0-9]/.test(password))
    ) {
      setError(
        'Use 12–128 characters with an uppercase letter, lowercase letter, number, and symbol.',
      );
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(
        `/api/auth/${reset ? 'reset-password' : 'forgot-password'}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(
            reset ? {token, password} : {email: email.trim()},
          ),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error || 'Unable to continue. Please try again.',
        );
      setPassword('');
      setConfirmation('');
      setDone(true);
    } catch (failure) {
      setError(
        failure instanceof Error && failure.name !== 'AbortError'
          ? failure.message
          : 'The connection timed out. Please try again.',
      );
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  const input =
    'mt-2 min-h-12 w-full rounded-xl border border-slate-600 bg-slate-900 px-4 py-3 text-white placeholder:text-slate-400';
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-950 px-5 py-10 text-white">
      <section
        aria-labelledby="recovery-title"
        className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/60 p-6 shadow-xl sm:p-8">
        <Link href="/login" className="text-sm font-semibold text-blue-300">
          iSaveCloud
        </Link>
        <h1 id="recovery-title" className="mt-6 text-2xl font-semibold">
          {done
            ? reset
              ? 'Password updated'
              : 'Check your email'
            : reset
            ? 'Choose a new password'
            : 'Forgot your password?'}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          {done
            ? reset
              ? 'Sign in with your new password. Existing sessions have been signed out. Your MFA settings remain enabled.'
              : 'If an account matches that email, you will receive a reset link. Check your inbox and spam folder. The link expires after 30 minutes.'
            : reset
            ? 'Create a password you do not use for another account. Resetting it signs out your existing sessions.'
            : 'Enter your account email and we will help you reset your password.'}
        </p>
        {!done && invalid && (
          <p
            role="alert"
            className="mt-5 rounded-lg bg-amber-950 p-4 text-sm text-amber-100">
            This reset link is missing or invalid. Request a new link below.
          </p>
        )}
        {!done && !invalid && (
          <form onSubmit={submit} className="mt-6 space-y-5" aria-busy={busy}>
            {!reset ? (
              <label className="block text-sm font-medium">
                Email address
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  className={input}
                  placeholder="you@example.com"
                  disabled={busy}
                />
              </label>
            ) : (
              <>
                <label className="block text-sm font-medium">
                  New password
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={128}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    className={input}
                    aria-describedby="password-help"
                    disabled={busy}
                  />
                </label>
                <p
                  id="password-help"
                  className="text-xs leading-5 text-slate-300">
                  12–128 characters, including an uppercase letter, lowercase
                  letter, number, and symbol.
                </p>
                <label className="block text-sm font-medium">
                  Confirm new password
                  <input
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    required
                    maxLength={128}
                    value={confirmation}
                    onChange={event => setConfirmation(event.target.value)}
                    className={input}
                    disabled={busy}
                  />
                </label>
              </>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-red-400/40 bg-red-950 p-3 text-sm text-red-100">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="min-h-12 w-full rounded-xl bg-blue-600 px-4 py-3 font-semibold hover:bg-blue-500 disabled:cursor-wait disabled:opacity-60">
              {busy
                ? 'Please wait…'
                : reset
                ? 'Update password'
                : 'Send reset link'}
            </button>
          </form>
        )}
        <div className="mt-6 flex flex-wrap gap-4 text-sm">
          <Link
            href="/login"
            className="text-blue-300 underline underline-offset-4">
            Back to sign in
          </Link>
          {(reset || done) && (
            <Link
              href="/forgot-password"
              className="text-blue-300 underline underline-offset-4">
              Request a new link
            </Link>
          )}
        </div>
        <nav
          aria-label="Legal"
          className="mt-8 flex gap-5 border-t border-slate-700 pt-4 text-xs text-slate-300">
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Service</Link>
        </nav>
      </section>
    </main>
  );
}

'use client';
import {Suspense, useEffect, useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {operationsRequest} from '@/components/operations-panel';
function AcceptInvitation() {
  const params = useSearchParams();
  const token = params.get('token') || '';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  useEffect(() => {
    fetch('/api/me/entitlements', {cache: 'no-store'})
      .then(response => setAuthenticated(response.ok))
      .catch(() => setAuthenticated(false));
  }, []);
  const accept = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await operationsRequest('invitations/accept', 'POST', {
        token,
      });
      window.location.assign(
        result.role === 'ADMIN' ? '/admin/dashboard' : '/staff/dashboard',
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Unable to accept invitation.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main
      style={{
        maxWidth: 520,
        margin: '10vh auto',
        padding: 28,
        fontFamily: 'Inter,Arial,sans-serif',
        color: '#15223a',
      }}>
      <h1>Join iSaveCloud Operations</h1>
      <p>
        Sign in with the verified email address that received this invitation,
        then accept the assigned role. Invitation links expire after 24 hours.
      </p>
      {error && (
        <p role="alert" style={{color: '#b42318'}}>
          {error}
        </p>
      )}
      {authenticated ? (
        <button
          disabled={busy || !/^[a-f0-9]{64}$/.test(token)}
          onClick={() => void accept()}>
          {busy ? 'Accepting…' : 'Accept invitation'}
        </button>
      ) : (
        <a
          href={`/login?redirectTo=${encodeURIComponent(
            `/operations-invite?token=${token}`,
          )}`}>
          Sign in to accept invitation
        </a>
      )}
      <p>
        <a href="/register">Create an account first</a>
      </p>
    </main>
  );
}
export default function InvitationPage() {
  return (
    <Suspense fallback={<p>Loading invitation…</p>}>
      <AcceptInvitation />
    </Suspense>
  );
}

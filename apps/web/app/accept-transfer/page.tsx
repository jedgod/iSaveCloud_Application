'use client';

import React, {useEffect, useState} from 'react';
import {liveRequest} from '@/lib/live-api-client';

type Result = {transfer: {state: string}; next?: string; message?: string};

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    if (parsed.code === 'TRANSFER_NOT_FOUND') return 'This invitation is not valid for this account. It may have expired, been used, or been sent to a different e-mail address.';
    return parsed.error || parsed.code || raw;
  } catch {
    return raw;
  }
}

/**
 * Recipient side of an ownership transfer. The invitation secret travels in the URL fragment (#secret=...), which browsers never send to a server or write
 * to access logs, and is removed from the address bar once read. Accepting does not make the recipient the owner: they must then enroll the device itself.
 */
export default function AcceptTransferPage() {
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const value = fragment.get('secret') || new URLSearchParams(window.location.search).get('secret') || '';
    setSecret(value);
    if (value) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function act(kind: 'accept' | 'decline') {
    setError('');
    setBusy(true);
    try {
      const response = await liveRequest<Result>(`/device-transfers/${kind}`, {method: 'POST', body: JSON.stringify({secret})});
      if (kind === 'accept') setResult(response);
      else setDeclined(true);
      setSecret('');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{maxWidth: 560, margin: '48px auto', padding: '0 16px', color: '#f2f4f8', lineHeight: 1.5}}>
      <h1 style={{fontSize: 24}}>Device ownership transfer</h1>
      {result ? (
        <section role="status">
          <p><strong>Accepted.</strong> You are not the owner yet.</p>
          <p>To finish, open the iSaveCloud app on the device you are receiving, sign in to your account and choose Enroll this device. Holding the device proves you have it. The offer stays open for 24 hours.</p>
        </section>
      ) : declined ? (
        <p role="status">You declined the transfer. The current owner has been told.</p>
      ) : secret ? (
        <section>
          <p>Someone wants to transfer a device to your iSaveCloud account. You will be asked to confirm with two-step verification.</p>
          <ul>
            <li>You become the owner only after you accept and then enroll the device yourself, with the device in hand.</li>
            <li>You will not receive the previous owner&apos;s photos, backups, files, location history or recovery reports.</li>
            <li>The device starts as a new, unverified device on your account. Location tracking uses a new consent from you.</li>
            <li>Accepting uses one of your plan&apos;s device slots.</li>
          </ul>
          <div style={{display: 'flex', gap: 12, marginTop: 16}}>
            <button type="button" disabled={busy} onClick={() => void act('accept')}>Accept transfer</button>
            <button type="button" disabled={busy} onClick={() => void act('decline')}>Decline</button>
          </div>
        </section>
      ) : (
        <p>Open the invitation link you were sent. This page needs the one-time link to continue.</p>
      )}
      {error ? <p role="alert" style={{color: '#fca5a5'}}>{error}</p> : null}
    </main>
  );
}

'use client';

import React, {useCallback, useEffect, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {deviceRequest} from '../services/device-api-client';

type Transfer = {id: string; state: string; reason?: string; invitationExpiresAt: string; createdAt: string; enrollmentExpiresAt?: string};
type Started = {transfer: Transfer; link: string; secret: string; consequences: string[]};

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw);
    return parsed.error || parsed.code || raw;
  } catch {
    return raw;
  }
}

const OPEN_STATES = new Set(['PENDING', 'ACCEPTED', 'BLOCKED']);

/**
 * Ownership transfer (R8.5), owner side. The server enforces everything (fresh MFA through the app's step-up prompt, the one-time invitation, blocks for
 * recovery cases / disputes / legal holds); this panel states the consequences, requires an explicit confirmation, and shows the one-time invitation exactly once.
 * The recipient becomes the owner only after they accept AND enroll the device themselves.
 */
export function OwnershipTransferPanel({deviceId, deviceName}: {deviceId: string; deviceName: string}) {
  const [email, setEmail] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState<Started | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);

  const load = useCallback(async () => {
    try {
      setTransfers(await deviceRequest<Transfer[]>(`/devices/${deviceId}/transfers`));
    } catch {
      setTransfers([]);
    }
  }, [deviceId]);
  useEffect(() => { void load(); }, [load]);

  const open = transfers.find(t => OPEN_STATES.has(t.state));

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      setStarted(await deviceRequest<Started>(`/devices/${deviceId}/transfers`, {method: 'POST', body: JSON.stringify({recipientEmail: email.trim(), confirm: confirmed})}));
      setEmail('');
      setConfirmed(false);
      await load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setError('');
    try {
      await deviceRequest(`/device-transfers/${id}/cancel`, {method: 'POST', body: '{}'});
      setStarted(null);
      await load();
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <div className="space-y-4 text-sm text-slate-200">
      <p>
        Transfer <strong>{deviceName}</strong> to another iSaveCloud account. You will be asked to confirm your identity with two-step verification.
      </p>
      <ul className="list-disc space-y-1 pl-5 text-slate-300">
        <li>The recipient becomes the owner only after they accept the invitation <em>and</em> enroll this device themselves, holding the device.</li>
        <li>Your photos, this device&apos;s registration location and its pending commands are removed or revoked. Your backups, files, reports and trusted contacts stay with you.</li>
        <li>The device is not erased, but its security key is replaced and it starts as a new, unverified device for the recipient.</li>
        <li>A device with an open lost/stolen case, an ownership dispute or a legal hold cannot be transferred.</li>
        <li>A completed transfer is not reversed automatically. The invitation expires after 24 hours and can be cancelled before it is completed.</li>
      </ul>

      {started ? (
        <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4" role="status">
          <p className="font-semibold text-emerald-200">Invitation created. Share this once, privately, with the recipient:</p>
          <Input readOnly value={`${window.location.origin}/accept-transfer#secret=${encodeURIComponent(started.secret)}`} onFocus={e => e.currentTarget.select()} aria-label="One-time invitation link" />
          <p className="text-xs text-slate-300">On a phone with the app, the same invitation opens as <code>{started.link}</code>.</p>
          <p className="text-xs text-slate-300">It is shown only now and cannot be recovered. It works once, only for the recipient&apos;s verified account, and expires in 24 hours.</p>
          <Button type="button" variant="outline" onClick={() => setStarted(null)}>I have shared it</Button>
        </div>
      ) : null}

      {open ? (
        <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-900/60 p-4">
          <p>
            Transfer status: <strong>{open.state}</strong>
            {open.reason ? ` (${open.reason})` : ''}. Invitation valid until {new Date(open.invitationExpiresAt).toLocaleString()}.
          </p>
          {open.state === 'ACCEPTED' ? <p className="text-slate-300">The recipient accepted. The transfer completes when they enroll the device.</p> : null}
          <Button type="button" variant="outline" onClick={() => void cancel(open.id)}>Cancel transfer</Button>
        </div>
      ) : (
        <form onSubmit={start} className="space-y-3">
          <label className="block space-y-1">
            <span>Recipient&apos;s e-mail address</span>
            <Input type="email" required autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} placeholder="recipient@example.com" />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-1" />
            <span>I understand what this does and that a completed transfer is not reversed automatically.</span>
          </label>
          <Button type="submit" disabled={busy || !confirmed || !email.trim()}>{busy ? 'Starting…' : 'Start transfer'}</Button>
        </form>
      )}

      {error ? <p role="alert" className="text-red-300">{error}</p> : null}

      {transfers.length > 0 ? (
        <details className="text-xs text-slate-400">
          <summary>History</summary>
          <ul className="mt-2 space-y-1">
            {transfers.map(t => (
              <li key={t.id}>{new Date(t.createdAt).toLocaleString()} — {t.state}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

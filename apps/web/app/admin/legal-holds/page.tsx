'use client';

// R8.3 legal-hold administration. Super Admin only (enforced by the API; this screen only explains the refusal). Placing or releasing a hold needs a
// written reason and an authenticator code from the last five minutes: the API answers 403 MFA_STEP_UP_REQUIRED and the app-wide step-up prompt asks
// for the code, then the same request is retried once. Every change is audited server-side. Coordinates are never shown here.
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {Scale} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';

type Hold = {deviceId: string; deviceName: string | null; ownerEmail: string | null; reason: string; since: string | null};
type Lookup = {deviceId: string; deviceName: string | null; ownerEmail: string | null; legalHold: boolean; reason: string; since: string | null};
type Dialog = {mode: 'place' | 'release'; deviceId: string; label: string} | null;

const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

async function api(path: string, init?: {method: string; body: unknown}) {
  const response = await fetch(`/api/operations/${path}`, {
    method: init?.method ?? 'GET',
    headers: init ? {'Content-Type': 'application/json'} : undefined,
    body: init ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Flegal-holds');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) {
    if (response.status === 403 && !result.code) throw new Error('Only a Super Admin can manage legal holds.');
    throw new Error(result.error || 'Unable to complete the operation.');
  }
  return result;
}

export default function LegalHoldsPage() {
  const [holds, setHolds] = useState<Hold[] | null>(null);
  const [error, setError] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [found, setFound] = useState<Lookup | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [toast, setToast] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      setHolds((await api('registration-location-holds')).holds as Hold[]);
    } catch (e) {
      setHolds([]);
      setError(e instanceof Error ? e.message : 'Unable to load legal holds.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function lookup(event: FormEvent) {
    event.preventDefault();
    setFound(null);
    const id = deviceId.trim();
    if (!ID_PATTERN.test(id)) { setError('Enter a valid device id.'); return; }
    try {
      setError('');
      setFound((await api(`devices/${encodeURIComponent(id)}/registration-location/hold`)) as Lookup);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lookup failed.');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    const reason = String(new FormData(event.currentTarget).get('reason') || '').trim();
    if (dialog.mode === 'place' && reason.length < 5) { setFormError('A written reason of at least 5 characters is required.'); return; }
    setBusy(true);
    setFormError('');
    try {
      await api(`devices/${encodeURIComponent(dialog.deviceId)}/registration-location/hold`, {method: 'PUT', body: {hold: dialog.mode === 'place', reason}});
      setToast(dialog.mode === 'place' ? 'Legal hold placed and recorded in the audit trail.' : 'Legal hold released and recorded in the audit trail.');
      setDialog(null);
      setFound(null);
      setDeviceId('');
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to change the legal hold.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell active="legal-holds" adminName="Super Administrator" adminRole="Super Admin">
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Legal holds</h1>
            <p>Preserve a device&apos;s registration-location record. A held record cannot be deleted by its owner, by removing the device, or by an erase request.</p>
          </div>
        </div>

        {error ? <div className={u.error} role="alert">{error}</div> : null}

        <form onSubmit={lookup} style={{display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0'}}>
          <label style={{flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 6, fontWeight: 600, fontSize: 13}}>
            Device id
            <input className={u.field} value={deviceId} onChange={event => setDeviceId(event.target.value)} placeholder="Device id from the Devices page" maxLength={64} autoComplete="off" />
          </label>
          <button type="submit" className={`${u.btn} ${u.primary}`} style={{alignSelf: 'flex-end'}}>Look up</button>
        </form>

        {found ? (
          <div className={u.card} style={{padding: 16, marginBottom: 16}}>
            <strong>{found.deviceName || found.deviceId}</strong>
            <div>{found.ownerEmail || 'Unknown owner'} · {found.legalHold ? `On legal hold since ${found.since ? new Date(found.since).toLocaleString() : 'unknown'}` : 'Not on hold'}</div>
            {found.legalHold ? <div>Reason: {found.reason}</div> : null}
            <div style={{marginTop: 10}}>
              {found.legalHold
                ? <button className={u.btn} onClick={() => { setFormError(''); setDialog({mode: 'release', deviceId: found.deviceId, label: found.deviceName || found.deviceId}); }}>Release hold</button>
                : <button className={`${u.btn} ${u.primary}`} onClick={() => { setFormError(''); setDialog({mode: 'place', deviceId: found.deviceId, label: found.deviceName || found.deviceId}); }}><Scale size={16} /> Place legal hold</button>}
            </div>
          </div>
        ) : null}

        <div className={u.tableWrap}>
          <table className={u.table}>
            <thead>
              <tr><th>Device</th><th>Owner</th><th>Reason</th><th>Since</th><th /></tr>
            </thead>
            <tbody>
              {(holds ?? []).map(hold => (
                <tr key={hold.deviceId}>
                  <td>{hold.deviceName || hold.deviceId}</td>
                  <td>{hold.ownerEmail || '—'}</td>
                  <td>{hold.reason}</td>
                  <td>{hold.since ? new Date(hold.since).toLocaleString() : '—'}</td>
                  <td><button className={u.btn} onClick={() => { setFormError(''); setDialog({mode: 'release', deviceId: hold.deviceId, label: hold.deviceName || hold.deviceId}); }}>Release</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {holds === null ? <div className={u.empty}>Loading legal holds…</div> : null}
          {holds && !holds.length && !error ? <div className={u.empty}>No registration locations are under legal hold.</div> : null}
        </div>
      </div>

      {toast ? <div className={u.toast} role="status">{toast}</div> : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(520px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            <form onSubmit={submit}>
              <h2 id="dialog-title">{dialog.mode === 'place' ? 'Place legal hold' : 'Release legal hold'}</h2>
              <p>{dialog.label}. You will be asked for your authenticator code. The change is recorded in the audit trail with your account.</p>
              {dialog.mode === 'place' ? (
                <label>
                  Written reason (required)
                  <textarea className={u.field} name="reason" required minLength={5} maxLength={500} rows={3} autoFocus />
                </label>
              ) : null}
              {formError ? <div className={u.error} role="alert">{formError}</div> : null}
              <div className={u.dialogActions}>
                <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>Cancel</button>
                <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>{busy ? 'Saving…' : dialog.mode === 'place' ? 'Place hold' : 'Release hold'}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}

'use client';
import {useCallback, useEffect, useState} from 'react';
import StaffShell from '@/components/staff/staff-shell';
import u from '../../admin/users/users.module.css';

type Dispute = {
  id: string;
  status: string;
  createdAt?: string;
  claimant?: string;
  existingOwner?: string;
  resolution?: string | null;
};
const STATUSES = ['OPEN', 'REVIEW', 'RESOLVED', 'REJECTED'];

// Staff-only. Authorization is enforced by the API (staff role); the web proxy adds the same-origin (CSRF) check.
// These actions only change the dispute record and are audited; they never transfer device ownership.
export default function DeviceDisputesPage() {
  const [status, setStatus] = useState('OPEN');
  const [items, setItems] = useState<Dispute[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [resolving, setResolving] = useState<{id: string; outcome: string; text: string} | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const r = await fetch(`/api/staff/ownership-disputes?status=${status}`, {credentials: 'same-origin', cache: 'no-store'});
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || (r.status === 403 ? 'Staff access is required.' : 'Could not load disputes.'));
      setItems((await r.json()).disputes || []);
    } catch (e) {
      setError((e as Error).message);
      setItems([]);
    }
  }, [status]);
  useEffect(() => {
    void load();
  }, [load]);

  async function post(id: string, action: string, body?: object) {
    setBusy(id);
    setError('');
    try {
      const r = await fetch(`/api/staff/ownership-disputes/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body || {}),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || 'Action rejected.');
      }
      setResolving(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  return (
    <StaffShell active="disputes" name="Support Team" role="Staff">
      <div className={u.page}>
      <div className={u.heading}>
        <div>
          <h1>Device Ownership Disputes</h1>
          <p>Review only. Resolving a dispute is recorded and audited; it does not move the device to another account.</p>
        </div>
      </div>
      <div role="tablist" style={{display: 'flex', gap: 8, margin: '12px 0', flexWrap: 'wrap'}}>
        {STATUSES.map((s) => (
          <button key={s} role="tab" aria-selected={s === status} onClick={() => setStatus(s)} className={`${u.btn} ${s === status ? u.primary : ''}`}>
            {s.charAt(0) + s.slice(1).toLowerCase()}
          </button>
        ))}
      </div>
      {error && <div className={u.error} role="alert">{error}</div>}
      {items.length === 0 && !error && <p style={{color: '#52627a'}}>No {status.toLowerCase()} disputes.</p>}
      <ul style={{listStyle: 'none', padding: 0, margin: 0}}>
        {items.map((d) => (
          <li key={d.id} className={u.card} style={{padding: 16, marginBottom: 12}}>
            <strong>{d.id}</strong> — {d.status}
            {d.createdAt ? ` — ${new Date(d.createdAt).toLocaleString()}` : ''}
            {d.claimant && <div>Claimant: {d.claimant} · Current owner: {d.existingOwner || 'unknown'}</div>}
            {d.resolution && <div>Resolution: {d.resolution}</div>}
            <div style={{display: 'flex', gap: 8, marginTop: 8}}>
              {d.status === 'OPEN' && (
                <button className={`${u.btn} ${u.primary}`} disabled={busy === d.id} onClick={() => post(d.id, 'start-review')}>
                  Start review
                </button>
              )}
              {d.status === 'REVIEW' &&
                ['RESOLVED', 'REJECTED'].map((o) => (
                  <button key={o} className={u.btn} disabled={busy === d.id} onClick={() => setResolving({id: d.id, outcome: o, text: ''})}>
                    {o === 'RESOLVED' ? 'Resolve' : 'Reject'}
                  </button>
                ))}
            </div>
            {resolving?.id === d.id && (
              <form
                style={{marginTop: 8}}
                onSubmit={(e) => {
                  e.preventDefault();
                  void post(d.id, 'resolve', {outcome: resolving.outcome, resolution: resolving.text});
                }}>
                <label>
                  Written reason for {resolving.outcome.toLowerCase()} (3–1000 characters)
                  <textarea
                    required
                    minLength={3}
                    maxLength={1000}
                    value={resolving.text}
                    onChange={(e) => setResolving({...resolving, text: e.target.value})}
                    className={u.field} style={{display: 'block', width: '100%', margin: '6px 0'}}
                  />
                </label>
                <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy === d.id}>
                  Confirm {resolving.outcome.toLowerCase()}
                </button>{' '}
                <button type="button" className={u.btn} onClick={() => setResolving(null)}>
                  Cancel
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
      </div>
    </StaffShell>
  );
}

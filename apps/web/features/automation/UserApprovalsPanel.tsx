'use client';

import {useCallback, useEffect, useState} from 'react';

type Approval = {id: string; action: string; status: string; payload: {title?: string; detail?: string}; requestedBy: string; decidedBy: string | null; decisionNote: string | null; createdAt: string; decidedAt: string | null; automationTitle: string; automationId: string};
type Escalated = {id: string; title: string; userId: string; escalatedAt: string};
const LABEL: Record<string, string> = {edit: 'Edit workflow', 'revoke-sessions': 'Revoke the owner’s sessions'};
const card = 'rounded-xl border border-[#1b3b59] bg-[#07192d] p-4';
const button = 'inline-flex items-center justify-center rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/automation-approvals${path}`, {method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', headers: body ? {'Content-Type': 'application/json'} : undefined, body: body ? JSON.stringify(body) : undefined});
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result as T;
}

/** Customer automation changes that wait for a second person. Decisions are saved by the service, then the list is reloaded. */
export default function UserApprovalsPanel(): React.JSX.Element {
  const [data, setData] = useState<{approvals: Approval[]; escalated: Escalated[]} | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try { setData(await call('')); setError(''); }
    catch (reason) { setData(null); setError(reason instanceof Error ? reason.message : 'Unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function decide(id: string, decision: 'APPROVE' | 'REJECT') {
    setBusy(id); setNotice('');
    try { const result = await call<{message: string}>(`/${encodeURIComponent(id)}/decision`, {decision, note: notes[id] || ''}); setNotice(result.message); await load(); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : 'The decision could not be saved.'); }
    finally { setBusy(''); }
  }

  const pending = data?.approvals.filter(item => item.status === 'PENDING') ?? [];
  const decided = data?.approvals.filter(item => item.status !== 'PENDING').slice(0, 8) ?? [];
  return (
    <section className={`${card} mt-4`} aria-label="Customer automation approvals">
      <h2 className="font-bold">Customer automation changes</h2>
      <p className="mt-1 text-sm text-slate-300">High-risk changes customers request on their own automations. A different person from the requester must decide, and you need the automation approval permission.</p>
      {error ? <p role="alert" className="mt-3 text-sm text-amber-200">{error}</p> : null}
      {notice ? <p role="status" className="mt-3 text-sm text-emerald-200">{notice}</p> : null}
      {data && !pending.length ? <p className="mt-3 text-sm text-slate-400">Nothing is waiting for approval.</p> : null}
      <ul className="mt-3 space-y-2">
        {pending.map(item => (
          <li key={item.id} className="rounded-lg border border-white/10 p-3 text-sm">
            <p><strong>{LABEL[item.action] ?? item.action}</strong> · {item.automationTitle}</p>
            {item.payload.title ? <p className="text-xs text-slate-300">New name: {item.payload.title}{item.payload.detail ? ` — ${item.payload.detail}` : ''}</p> : null}
            <p className="text-xs text-slate-400">Requested {new Date(item.createdAt).toLocaleString()}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input aria-label="Decision note" placeholder="Note (optional)" maxLength={300} value={notes[item.id] ?? ''} onChange={event => setNotes(previous => ({...previous, [item.id]: event.target.value}))} className="min-w-[180px] flex-1 rounded-lg border border-[#31516d] bg-[#04101e] px-2 py-1.5 text-sm" />
              <button type="button" className={button} disabled={busy === item.id} onClick={() => void decide(item.id, 'APPROVE')}>Approve</button>
              <button type="button" className={button} disabled={busy === item.id} onClick={() => void decide(item.id, 'REJECT')}>Reject</button>
            </div>
          </li>
        ))}
      </ul>
      {data?.escalated.length ? <><h3 className="mt-4 text-sm font-bold">Escalated by customers</h3><ul className="mt-2 space-y-1 text-xs text-slate-300">{data.escalated.map(item => <li key={item.id}>{item.title} · {new Date(item.escalatedAt).toLocaleString()}</li>)}</ul></> : null}
      {decided.length ? <><h3 className="mt-4 text-sm font-bold">Recent decisions</h3><ul className="mt-2 space-y-1 text-xs text-slate-300">{decided.map(item => <li key={item.id}>{LABEL[item.action] ?? item.action} · {item.automationTitle} · <strong>{item.status}</strong></li>)}</ul></> : null}
    </section>
  );
}

'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Calendar, Check, CircleCheck, Clock, FileText, Plus, Search, TriangleAlert, User} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {initials} from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../../admin/users/users.module.css';
import s from './handoff.module.css';

type Item = {kind: 'case' | 'incident'; id: string; ref: string; sub: string; issue: string; priority: 'High' | 'Medium' | 'Low'; owner: string | null; next: string; due: string | null; overdue: boolean};
type Current = {id: string; fromId: string; fromName: string; toId: string; toName: string; summary: string | null; checklist: Record<string, boolean>; snapshot: {items: number; incidents: number}; createdAt: string};
type Overview = {
  kpis: {open: number; priority: number; priorityToday: number; incidents: number; notes: number};
  counts: {cases: number; callbacks: number; incidents: number; approvals: number};
  items: Item[];
  totalItems: number;
  current: Current | null;
  notes: {id: string; authorId: string; authorName: string; body: string; createdAt: string}[];
  history: {id: string; fromName: string; toName: string; status: string; snapshot: {items: number; incidents: number}; summary: string | null; createdAt: string}[];
  staff: {id: string; name: string}[];
  me: string;
};
const CHECKS: [string, string, (c: Overview['counts']) => string][] = [
  ['cases', 'Review unresolved cases', c => `${c.cases} open item${c.cases === 1 ? '' : 's'} require follow-up`],
  ['callbacks', 'Note customer callbacks', c => `${c.callbacks} customer${c.callbacks === 1 ? '' : 's'} awaiting a first response`],
  ['incidents', 'Provide incident updates', c => `${c.incidents} active incident${c.incidents === 1 ? '' : 's'} to monitor`],
  ['approvals', 'Confirm required approvals', c => `${c.approvals} item${c.approvals === 1 ? '' : 's'} pending manager review`],
];
const stamp = (v: string | null) => (v ? new Date(v).toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—');
const short = (v: string) => new Date(v).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {method, headers: body === undefined ? undefined : {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fhandoff');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

export default function ShiftHandoffPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [range, setRange] = useState('7');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<'create' | 'note' | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(async () => {
    try {
      setData(await api(`handoff-overview?range=${range}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load the handoff.');
    }
  }, [range]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setDialog(null);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  async function run(path: string, method: string, body: unknown, message: string, closeDialog = true) {
    setBusy(true);
    setFormError('');
    try {
      await api(path, method, body);
      if (closeDialog) setDialog(null);
      if (message) notify(message);
      await load();
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Unable to save.';
      if (closeDialog && dialog) setFormError(text);
      else notify(text);
    } finally {
      setBusy(false);
    }
  }

  const cur = data?.current ?? null;
  const done = cur ? CHECKS.filter(([key]) => cur.checklist[key]).length : 0;
  const mineOut = cur ? cur.fromId === data?.me : false;
  const mineIn = cur ? cur.toId === data?.me : false;
  const complete = done === CHECKS.length;
  const needle = query.trim().toLowerCase();
  const history = (data?.history ?? []).filter(h => !needle || `${h.fromName} ${h.toName} ${h.summary ?? ''} ${stamp(h.createdAt)}`.toLowerCase().includes(needle));
  const k = data?.kpis;

  return (
    <StaffShell active="handoff" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} alerts={cur && mineIn ? 1 : 0} onBell={() => notify(cur && mineIn ? `${cur.fromName} has a handoff for you to acknowledge.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div><h1>Shift Handoff</h1><p>Pass active customer work and service context to the next team</p></div>
          <div className={u.actions}>
            <button className={`${u.btn} ${u.primary}`} disabled={Boolean(cur)} title={cur ? 'A handoff is already waiting to be acknowledged' : undefined} onClick={() => { setFormError(''); setDialog('create'); }}><Plus size={16} /> Create Handoff</button>
            <button className={u.btn} onClick={() => document.getElementById('history')?.scrollIntoView({behavior: 'smooth'})}><Clock size={16} /> View Handoff History</button>
          </div>
        </div>
        {error ? <div className={u.error} role="alert">{error} <button className={u.link} onClick={() => void load()}>Retry</button></div> : null}

        <div className={s.kpis}>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}><FileText size={26} /></span><div><span>Open Items</span><b>{k?.open ?? '—'}</b><small>Unresolved customer cases</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#fde4e5', color: '#c63a3f'}}><TriangleAlert size={26} /></span><div><span>Priority Cases</span><b>{k?.priority ?? '—'}</b><small>{k?.priorityToday ?? 0} due within 24 hours</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#fff1dc', color: '#d98a00'}}><TriangleAlert size={26} /></span><div><span>Active Incidents</span><b>{k?.incidents ?? '—'}</b><small>Not yet resolved</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62'}}><FileText size={26} /></span><div><span>Notes Added</span><b>{k?.notes ?? '—'}</b><small>Since last handoff</small></div></div>
        </div>

        <section className={`${u.card} ${s.panel}`} style={{marginBottom: 12}} aria-label="Current handoff summary">
          <h2>Current Handoff Summary</h2>
          <div className={s.summary}>
            <div><h4>Outgoing Shift Owner</h4><div className={s.person}><span className={s.avatar}>{initials(cur?.fromName || me?.name || '?')}</span><span><b>{cur?.fromName ?? me?.name ?? '—'}</b><small>{cur ? 'Support staff' : 'You, if you create the handoff'}</small></span></div></div>
            <div><h4>Incoming Shift</h4>{cur ? <div className={s.person}><span className={s.avatar}>{initials(cur.toName)}</span><span><b>{cur.toName}</b><small>Support staff</small></span></div> : <span className={s.muted}>Chosen when you create the handoff</span>}</div>
            <div><h4>Handoff Time</h4><div className={s.person}><Calendar size={20} color="#2a5db8" /><span><b>{cur ? stamp(cur.createdAt) : '—'}</b></span></div></div>
            <div><h4>Status</h4>{cur ? <span className={`${s.pill} ${complete ? s.pGreen : s.pAmber}`}>{complete ? 'Ready for Handoff' : 'Checklist in progress'}</span> : <span className={`${s.pill} ${s.pGray}`}>No handoff in progress</span>}
              <div className={s.muted} style={{marginTop: 6}}>{cur ? (cur.summary || 'No summary note') : 'Create a handoff to record the open work.'}</div></div>
          </div>
        </section>

        <div className={s.layout}>
          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Priority items">
              <div className={s.head}><h2>Priority Items for Next Shift</h2><button className={s.link} onClick={() => setDialog('all')}>View all ({data?.totalItems ?? 0})</button></div>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th>Type</th><th>Case / Incident</th><th>Issue</th><th>Priority</th><th>Current Owner</th><th>Next Action</th><th>Due</th></tr></thead>
                  <tbody>
                    {(data?.items ?? []).map(item => (
                      <tr key={`${item.kind}-${item.id}`}>
                        <td>{item.kind === 'incident' ? <TriangleAlert size={16} color="#e03c43" style={{verticalAlign: '-3px', marginRight: 6}} /> : <User size={16} color="#0866e8" style={{verticalAlign: '-3px', marginRight: 6}} />}{item.kind === 'incident' ? 'Incident' : 'Case'}</td>
                        <td><a className={s.ref} href={item.kind === 'incident' ? '/staff/incidents' : `/staff/queue?q=${item.ref}`}>{item.ref}</a><small>{item.sub}</small></td>
                        <td>{item.issue}</td>
                        <td><span className={`${s.pill} ${s['p' + item.priority]}`}>{item.priority}</span></td>
                        <td>{item.owner ? <span className={s.person}><span className={`${s.avatar} ${s.avatarSm}`}>{initials(item.owner)}</span>{item.owner}</span> : <span className={s.muted}>Unassigned</span>}</td>
                        <td>{item.next}</td>
                        <td className={item.overdue || item.kind === 'incident' ? s.red : undefined}>{item.kind === 'incident' ? 'Ongoing' : item.due ? (item.overdue ? 'Overdue · ' : '') + short(item.due) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data && !data.items.length ? <div className={u.empty}>Nothing is open. Nothing needs handing over.</div> : null}
              </div>
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Shift notes">
              <div className={s.head}><h2>Shift Notes &amp; Updates</h2><button className={u.btn} onClick={() => { setFormError(''); setDialog('note'); }}><Plus size={15} /> Add Note</button></div>
              <div className={s.notes}>
                {(data?.notes ?? []).slice(0, 5).map(note => (
                  <div key={note.id} className={s.note}><span className={`${s.avatar} ${s.avatarSm}`}>{initials(note.authorName)}</span><div><b>{note.authorName}</b><small>{short(note.createdAt)}</small></div><p>{note.body}</p></div>
                ))}
                {data && !data.notes.length ? <div className={u.empty}>No shift notes yet.</div> : null}
              </div>
            </section>
          </div>

          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Handoff checklist">
              <div className={s.head}><h2>Handoff Checklist</h2><span className={s.muted}>{cur ? `${done} of ${CHECKS.length} complete` : 'No handoff yet'}</span></div>
              {CHECKS.map(([key, label, detail]) => (
                <label key={key} className={s.check}>
                  <input type="checkbox" checked={Boolean(cur?.checklist[key])} disabled={!cur || !mineOut || busy} onChange={event => void run(`handoffs/${cur?.id}`, 'PATCH', {action: 'check', item: key, done: event.target.checked}, '', false)} />
                  <span><b>{label}</b><small>{data ? detail(data.counts) : ''}</small></span>
                </label>
              ))}
              <div className={s.ready}>
                <b>{cur ? (complete ? 'Ready for incoming team' : 'Complete the checklist first') : 'Create a handoff to begin'}</b>
                <small>{cur ? (mineIn ? 'Review the work above, then acknowledge the handoff.' : mineOut ? 'The incoming person acknowledges once every item is ticked.' : `Waiting for ${cur.toName} to acknowledge.`) : 'The outgoing owner ticks each item; the incoming person acknowledges.'}</small>
                <button className={`${u.btn} ${u.primary}`} style={{width: '100%', justifyContent: 'center'}} disabled={!cur || !mineIn || !complete || busy} onClick={() => void run(`handoffs/${cur?.id}`, 'PATCH', {action: 'acknowledge'}, 'Handoff acknowledged and recorded in the audit trail.', false)}><Check size={16} /> Acknowledge Handoff</button>
                {cur && (mineOut || false) ? <button className={u.link} style={{marginTop: 8}} onClick={() => void run(`handoffs/${cur.id}`, 'PATCH', {action: 'cancel'}, 'Handoff cancelled.', false)}>Cancel handoff</button> : null}
              </div>
            </section>
          </div>
        </div>

        <section id="history" className={`${u.card} ${s.panel}`} aria-label="Handoff history">
          <div className={s.head}>
            <h2>Handoff History</h2>
            <label className={s.searchBox} style={{maxWidth: 380}}><Search size={15} /><input aria-label="Search handoffs" placeholder="Search handoff notes, owner, or date…" value={query} onChange={event => setQuery(event.target.value)} /></label>
            <select className={s.control} style={{width: 150}} aria-label="History range" value={range} onChange={event => setRange(event.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table} style={{minWidth: 640}}>
              <thead><tr><th>Date &amp; Time</th><th>From</th><th>To</th><th>Notes</th><th>Status</th></tr></thead>
              <tbody>
                {history.map(h => (
                  <tr key={h.id}><td>{stamp(h.createdAt)}</td><td>{h.fromName}</td><td>{h.toName}</td><td>{h.snapshot.items} item{h.snapshot.items === 1 ? '' : 's'}, {h.snapshot.incidents} incident{h.snapshot.incidents === 1 ? '' : 's'}{h.summary ? ` · ${h.summary}` : ''}</td>
                    <td><span className={`${s.pill} ${h.status === 'ACKNOWLEDGED' ? s.pGreen : h.status === 'PENDING' ? s.pBlue : s.pGray}`}>{h.status === 'ACKNOWLEDGED' ? 'Completed' : h.status === 'PENDING' ? 'Ready' : 'Cancelled'}</span></td></tr>
                ))}
              </tbody>
            </table>
            {data && !history.length ? <div className={u.empty}>No handoffs in this period.</div> : null}
          </div>
        </section>
      </div>

      {toast ? <div className={u.toast} role="status">{toast}</div> : null}
      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(560px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog === 'create' && data ? (
              <form className={s.form} onSubmit={event => { event.preventDefault(); const f = new FormData(event.currentTarget); void run('handoffs', 'POST', {toId: String(f.get('to') || ''), summary: String(f.get('summary') || '').trim() || undefined}, 'Handoff created. Complete the checklist so the incoming person can acknowledge it.'); }}>
                <h2 id="dialog-title" style={{margin: 0}}>Create handoff</h2>
                <p style={{margin: 0}}>This records {data.kpis.open} open item{data.kpis.open === 1 ? '' : 's'} and {data.kpis.incidents} active incident{data.kpis.incidents === 1 ? '' : 's'} as they are now.</p>
                <label>Incoming staff member<select className={s.control} name="to" defaultValue=""><option value="" disabled>Choose…</option>{data.staff.filter(p => p.id !== data.me).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                <label>Summary for the incoming shift (optional)<textarea className={s.textarea} name="summary" maxLength={2000} autoFocus /></label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}><button type="button" className={u.btn} onClick={() => setDialog(null)}>Cancel</button><button className={`${u.btn} ${u.primary}`} disabled={busy}>{busy ? 'Creating…' : 'Create handoff'}</button></div>
              </form>
            ) : null}
            {dialog === 'note' ? (
              <form className={s.form} onSubmit={event => { event.preventDefault(); const f = new FormData(event.currentTarget); void run('handoff-notes', 'POST', {body: String(f.get('body') || '').trim()}, 'Note added.'); }}>
                <h2 id="dialog-title" style={{margin: 0}}>Add shift note</h2>
                <p style={{margin: 0}}>Visible to all staff. Do not include passwords, codes or unmasked customer details.</p>
                <textarea className={s.textarea} name="body" maxLength={1000} autoFocus aria-label="Note" />
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}><button type="button" className={u.btn} onClick={() => setDialog(null)}>Cancel</button><button className={`${u.btn} ${u.primary}`} disabled={busy}>{busy ? 'Saving…' : 'Add note'}</button></div>
              </form>
            ) : null}
            {dialog === 'all' ? (
              <div><h2 id="dialog-title">All priority items</h2><p>{data?.totalItems ?? 0} open. The table shows the most urgent eight; open the queue for the rest.</p>
                <div className={u.dialogActions}><a className={u.btn} href="/staff/queue">Open Customer Queue</a><button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>Close</button></div></div>
            ) : null}
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}

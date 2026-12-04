'use client';
/**
 * Staff User Mgt sections connected to customers and to administrators. Every read and change goes through the operations
 * API (src/routes/staff-extras.js), which decides what each role may see and do and writes the audit trail:
 *  - Customer Actions  my customers (masked), notes, requests to an administrator, lookup history; admins decide requests
 *  - Availability      my status, who is online, automatic assignment
 *  - Coaching          goals, notes and praise from administrators; customer satisfaction
 *  - Access Reviews    periodic Super Admin re-confirmation of department permissions
 *  - On/Offboarding    onboarding checklist; one-step offboarding
 *  - Announcements     notices for staff, with read receipts
 *  - Activity Alerts   lookup bursts, new-device sign-ins and out-of-hours activity (administrators)
 */
import Link from 'next/link';
import {useMemo, useState} from 'react';
import type {FormEvent} from 'react';
import {
  Archive, BellRing, Check, CheckCheck, ChevronDown, CircleCheck, ClipboardList, Megaphone, MessageSquareText, Pin, Search, Send, ShieldAlert,
  ShieldCheck, ThumbsDown, ThumbsUp, Trash2, UserMinus, Wand2, X,
} from 'lucide-react';
import {Empty, ErrorLine, FlashLine, Header, Pill, api, danger, field, ghost, panel, primary, useActions, useResource} from './StaffTabs';
import type {TabContext} from './StaffTabs';
import {relativeTime} from './staff-data';
import type {TabKey} from './staff-data';

const th = 'px-3 py-2 font-semibold';
const td = 'px-3 py-2 align-top';
const tableHead = 'border-b border-white/10 text-left text-[11px] uppercase tracking-wide text-slate-400';
const loadingBox = (text: string) => <section className={`${panel} grid h-40 place-items-center text-sm text-slate-400`}>{text}</section>;
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : '—');
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, {dateStyle: 'medium'}) : '—');

function Satisfaction({up, down, percent, days}: {up: number; down: number; percent: number | null; days: number}): React.JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <p className="text-3xl font-bold leading-none">{percent === null ? '—' : `${percent}%`}</p>
      <div className="text-xs text-slate-300">
        <p className="flex items-center gap-2"><span className="inline-flex items-center gap-1"><ThumbsUp aria-hidden="true" className="h-3.5 w-3.5 text-emerald-300" />{up}</span><span className="inline-flex items-center gap-1"><ThumbsDown aria-hidden="true" className="h-3.5 w-3.5 text-rose-300" />{down}</span></p>
        <p className="text-slate-400">{up + down === 0 ? `No ratings in the last ${days} days` : `satisfied, last ${days} days`}</p>
      </div>
    </div>
  );
}

// ================================================================ Customer Actions
type CustomerRow = {id: string; reference: string; name: string; email: string; plan: string; tickets: number; open: number; lastContact: string | null; lastSubject: string | null; rating: {up: number; down: number}; notes: number; flagged: boolean};
type LookupRow = {id: string; customerId: string; reference: string; name: string; email: string; method: string; ticketRef: string | null; createdAt: string; expiresAt: string; active: boolean};
type RequestRow = {id: string; kind: string; kindLabel: string; customerId: string; reference: string; customerName: string; customerEmail: string; ticketRef: string | null; reason: string; requestedByName: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; decidedByName: string | null; decidedAt: string | null; decisionNote: string | null; result: string | null; createdAt: string};
type MyCustomers = {customers: CustomerRow[]; lookups: LookupRow[]; satisfaction: {up: number; down: number; percent: number | null; days: number}; requestKinds: Record<string, string>};
type Note = {id: string; authorName: string; body: string; pinned: boolean; createdAt: string; mine: boolean};

const statusPill = (status: RequestRow['status']) => (
  <Pill tone={status === 'PENDING' ? 'amber' : status === 'APPROVED' ? 'green' : 'red'}>{status === 'PENDING' ? 'Waiting' : status === 'APPROVED' ? 'Approved' : 'Rejected'}</Pill>
);

function CustomerPanel({customer, kinds, onDone}: {customer: {id: string; name: string; reference: string}; kinds: Record<string, string>; onDone: () => void}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const notes = useResource<{notes: Note[]}>(`customer-notes/${encodeURIComponent(customer.id)}`, key);
  const {busy, flash, setFlash, run} = useActions();
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [kind, setKind] = useState(Object.keys(kinds)[0] ?? 'password_reset');
  const [reason, setReason] = useState('');
  const [ticketRef, setTicketRef] = useState('');

  const addNote = (event: FormEvent) => {
    event.preventDefault();
    if (!body.trim()) return;
    void run('note', async () => {
      await api(`customer-notes/${encodeURIComponent(customer.id)}`, {method: 'POST', body: {body: body.trim(), pinned}});
      setBody(''); setPinned(false); setKey(value => value + 1); onDone();
      return 'Note added.';
    });
  };
  const request = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) return;
    void run('request', async () => {
      await api('customer-requests', {method: 'POST', body: {customerId: customer.id, kind, reason: reason.trim(), ticketRef: ticketRef.trim() || undefined}});
      setReason(''); setTicketRef(''); onDone();
      return 'Request sent. An administrator will approve or reject it.';
    });
  };

  return (
    <div className="grid gap-3 border-t border-white/10 bg-[#05111f]/60 px-3 py-3 lg:grid-cols-2">
      <FlashLine flash={flash} onClose={() => setFlash(null)} />
      <div className="lg:col-span-2 -mt-1 text-xs text-slate-400">Working with <span className="font-semibold text-slate-200">{customer.name}</span> · {customer.reference}</div>
      <section aria-label="Account notes">
        <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-violet-300"><MessageSquareText aria-hidden="true" className="h-3.5 w-3.5" /> Account notes</h3>
        {notes.error ? <ErrorLine message={notes.error} onRetry={notes.reload} /> : null}
        <ul className="max-h-48 space-y-1.5 overflow-y-auto">
          {(notes.data?.notes ?? []).map(note => (
            <li key={note.id} className={`rounded-lg border px-2.5 py-1.5 text-sm ${note.pinned ? 'border-amber-400/40 bg-amber-500/10' : 'border-white/10 bg-white/[.03]'}`}>
              <p className="whitespace-pre-wrap">{note.pinned ? <Pin aria-label="Pinned" className="mr-1 inline h-3.5 w-3.5 text-amber-300" /> : null}{note.body}</p>
              <p className="mt-0.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>{note.authorName} · {relativeTime(note.createdAt)}</span>
                {note.mine ? (
                  <button type="button" disabled={busy !== null} onClick={() => void run(`del-${note.id}`, async () => { await api(`customer-notes/note/${note.id}`, {method: 'DELETE'}); setKey(value => value + 1); onDone(); return 'Note removed.'; })} className="rounded p-0.5 hover:bg-white/10" aria-label="Remove note"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                ) : null}
              </p>
            </li>
          ))}
          {notes.data && !notes.data.notes.length ? <li className="text-xs text-slate-400">No notes yet. Add context the next person should know, such as a preferred contact method.</li> : null}
        </ul>
        <form onSubmit={addNote} className="mt-2 flex flex-col gap-1.5">
          <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={1000} rows={2} placeholder="e.g. Prefers email; VIP; already tried reinstalling" className={field} aria-label="New note" />
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={pinned} onChange={event => setPinned(event.target.checked)} /> Pin to the top</label>
            <button type="submit" disabled={!body.trim() || busy !== null} className={primary}><Check aria-hidden="true" className="h-3.5 w-3.5" /> Add note</button>
          </div>
        </form>
      </section>
      <section aria-label="Request an administrator action">
        <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-violet-300"><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" /> Ask an administrator to act</h3>
        <p className="mb-2 text-xs text-slate-400">Staff never act on customer accounts alone. An administrator approves or rejects the request, and the action is carried out on approval.</p>
        <form onSubmit={request} className="grid gap-1.5">
          <select value={kind} onChange={event => setKind(event.target.value)} className={field} aria-label="Action">
            {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input value={ticketRef} onChange={event => setTicketRef(event.target.value)} maxLength={40} placeholder="Ticket number (optional)" className={field} aria-label="Ticket number" />
          <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={2} placeholder="Why is this needed? (required)" className={field} aria-label="Reason" />
          <button type="submit" disabled={!reason.trim() || busy !== null} className={`${primary} justify-self-end`}><Send aria-hidden="true" className="h-3.5 w-3.5" /> Send request</button>
        </form>
      </section>
    </div>
  );
}

function AdminRequests(): React.JSX.Element {
  const [key, setKey] = useState(0);
  const {data, error, loading, reload} = useResource<{requests: RequestRow[]}>('customer-requests?scope=all', key);
  const {busy, flash, setFlash, run} = useActions();
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');
  const rows = (data?.requests ?? []).filter(row => filter === 'ALL' || row.status === 'PENDING');
  const decide = (row: RequestRow, decision: 'APPROVED' | 'REJECTED') => {
    const note = decision === 'REJECTED' ? window.prompt('Reason for rejecting (shown to the requester):') : window.confirm(`${row.kindLabel} for ${row.customerName} (${row.reference})?\n\nRequested by ${row.requestedByName}: “${row.reason}”`) ? '' : null;
    if (note === null) return;
    void run(row.id, async () => {
      const result = await api<{request: RequestRow}>(`customer-requests/${row.id}/decision`, {method: 'POST', body: {decision, note: note || undefined}});
      setKey(value => value + 1);
      return decision === 'APPROVED' ? result.request.result || 'Approved.' : 'Request rejected.';
    });
  };
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading requests…' : '');
  const waiting = data.requests.filter(row => row.status === 'PENDING').length;
  return (
    <section className={panel}>
      <Header title="Customer action requests" detail="Staff ask; an administrator other than the requester approves. Approving carries the action out and records it in the audit log.">
        <div role="group" aria-label="Show" className="flex rounded-lg border border-[#1b3b59] p-0.5 text-xs">
          {(['PENDING', 'ALL'] as const).map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-md px-2 py-0.5 ${filter === value ? 'bg-violet-600 text-white' : 'text-slate-300'}`}>{value === 'PENDING' ? `Waiting (${waiting})` : 'All'}</button>)}
        </div>
      </Header>
      <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
      {rows.length ? (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className={tableHead}><tr><th className={th}>Request</th><th className={th}>Customer</th><th className={th}>Reason</th><th className={th}>Requested</th><th className={th}>Status</th><th className={`${th} text-right`}>Decision</th></tr></thead>
          <tbody>{rows.map(row => (
            <tr key={row.id} className="border-b border-white/5 last:border-0">
              <td className={td}><p className="font-semibold">{row.kindLabel}</p>{row.ticketRef ? <p className="text-xs text-slate-400">Ticket {row.ticketRef}</p> : null}</td>
              <td className={td}><p>{row.customerName}</p><p className="text-xs text-slate-400">{row.customerEmail} · {row.reference}</p></td>
              <td className={`${td} max-w-64 text-xs text-slate-300`}>{row.reason}</td>
              <td className={`${td} text-xs`}><p>{row.requestedByName}</p><p className="text-slate-400">{relativeTime(row.createdAt)}</p></td>
              <td className={td}>{statusPill(row.status)}{row.result ? <p className="mt-0.5 text-[11px] text-slate-400">{row.result}</p> : null}{row.decisionNote ? <p className="mt-0.5 text-[11px] text-slate-400">“{row.decisionNote}”</p> : null}</td>
              <td className={`${td} text-right`}>
                {row.status === 'PENDING' ? (
                  <span className="inline-flex gap-1.5">
                    <button type="button" disabled={busy !== null} onClick={() => decide(row, 'APPROVED')} className={primary}><Check aria-hidden="true" className="h-3.5 w-3.5" /> Approve</button>
                    <button type="button" disabled={busy !== null} onClick={() => decide(row, 'REJECTED')} className={danger}><X aria-hidden="true" className="h-3.5 w-3.5" /> Reject</button>
                  </span>
                ) : <span className="text-xs text-slate-400">{row.decidedByName} · {relativeTime(row.decidedAt)}</span>}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty>{filter === 'PENDING' ? 'Nothing is waiting for a decision.' : 'No requests yet.'}</Empty>}
    </section>
  );
}

export function CustomersTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const mine = useResource<MyCustomers>('my-customers', key);
  const requests = useResource<{requests: RequestRow[]}>('customer-requests', key);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(ctx.role);
  const customers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (mine.data?.customers ?? []).filter(row => !q || `${row.name} ${row.email} ${row.reference} ${row.lastSubject ?? ''}`.toLowerCase().includes(q));
  }, [mine.data, query]);

  return (
    <div className="grid gap-2 xl:grid-cols-12">
      {isAdmin && !ctx.readOnly ? <div className="xl:col-span-12"><AdminRequests /></div> : null}
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="My customers" detail="Customers from tickets assigned to you. Details are masked; open Customer lookup and verify identity to see the full account.">
          <label className="relative"><Search aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter" aria-label="Filter customers" className={`${field} w-40 pl-7`} /></label>
          <Link href="/staff/lookup" className={ghost}><Search aria-hidden="true" className="h-3.5 w-3.5" /> Customer lookup</Link>
        </Header>
        {mine.error ? <ErrorLine message={mine.error} onRetry={mine.reload} /> : !mine.data ? <p className="px-3 pb-3 text-sm text-slate-400">Loading…</p> : customers.length ? (
          <ul className="divide-y divide-white/5">
            {customers.map(row => (
              <li key={row.id}>
                <button type="button" aria-expanded={openId === row.id} onClick={() => setOpenId(openId === row.id ? null : row.id)} className="grid w-full grid-cols-[1fr_auto] items-center gap-2 px-3 py-2 text-left hover:bg-white/[.03] sm:grid-cols-[1.4fr_1fr_auto_auto_auto]">
                  <span className="min-w-0"><span className="flex items-center gap-1.5 font-semibold">{row.name}{row.flagged ? <Pin aria-label="Has a pinned note" className="h-3.5 w-3.5 text-amber-300" /> : null}</span><span className="block truncate text-xs text-slate-400">{row.email} · {row.reference} · {row.plan}</span></span>
                  <span className="hidden min-w-0 text-xs text-slate-300 sm:block"><span className="block truncate">{row.lastSubject ?? '—'}</span><span className="text-slate-400">{relativeTime(row.lastContact)}</span></span>
                  <span className="hidden text-xs sm:block">{row.open ? <Pill tone="amber">{row.open} open</Pill> : <Pill tone="slate">{row.tickets} ticket{row.tickets === 1 ? '' : 's'}</Pill>}</span>
                  <span className="hidden items-center gap-2 text-xs text-slate-300 sm:flex"><span className="inline-flex items-center gap-0.5"><ThumbsUp aria-hidden="true" className="h-3 w-3 text-emerald-300" />{row.rating.up}</span><span className="inline-flex items-center gap-0.5"><ThumbsDown aria-hidden="true" className="h-3 w-3 text-rose-300" />{row.rating.down}</span><span className="inline-flex items-center gap-0.5"><MessageSquareText aria-hidden="true" className="h-3 w-3" />{row.notes}</span></span>
                  <ChevronDown aria-hidden="true" className={`h-4 w-4 text-slate-400 transition-transform ${openId === row.id ? 'rotate-180' : ''}`} />
                </button>
                {openId === row.id ? <CustomerPanel customer={row} kinds={mine.data?.requestKinds ?? {}} onDone={() => setKey(value => value + 1)} /> : null}
              </li>
            ))}
          </ul>
        ) : <Empty>{query ? 'No customer matches the filter.' : 'No customers yet. Customers appear here when a ticket is assigned to you.'}</Empty>}
      </section>
      <div className="grid min-w-0 content-start gap-2 xl:col-span-4">
        <section className={`${panel} p-3`}>
          <h2 className="text-sm font-bold">My customer satisfaction</h2>
          <p className="mb-2 text-xs text-slate-400">Customers rate solved requests with a thumbs up or down.</p>
          {mine.data ? <Satisfaction {...mine.data.satisfaction} /> : <p className="text-sm text-slate-400">—</p>}
        </section>
        <section className={panel}>
          <Header title="My requests" detail="Actions you asked an administrator to take." />
          {(requests.data?.requests ?? []).length ? (
            <ul className="max-h-60 divide-y divide-white/5 overflow-y-auto">{requests.data!.requests.slice(0, 20).map(row => (
              <li key={row.id} className="px-3 py-1.5 text-sm">
                <p className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{row.kindLabel}</span>{statusPill(row.status)}</p>
                <p className="truncate text-xs text-slate-400">{row.customerName} · {relativeTime(row.createdAt)}{row.result ? ` · ${row.result}` : ''}{row.decisionNote ? ` · “${row.decisionNote}”` : ''}</p>
              </li>
            ))}</ul>
          ) : <Empty>No requests yet.</Empty>}
        </section>
        <section className={panel}>
          <Header title="My lookup history" detail="Every identity-verified lookup is recorded with its reason." />
          {(mine.data?.lookups ?? []).length ? (
            <ul className="max-h-60 divide-y divide-white/5 overflow-y-auto">{mine.data!.lookups.map(row => (
              <li key={row.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0"><span className="block truncate">{row.name} <span className="text-xs text-slate-400">· {row.reference}</span></span><span className="block truncate text-xs text-slate-400">{row.method.replace(/_/g, ' ')}{row.ticketRef ? ` · ${row.ticketRef}` : ''} · {relativeTime(row.createdAt)}</span></span>
                {row.active ? <Pill tone="green">Active</Pill> : <Pill tone="slate">Expired</Pill>}
              </li>
            ))}</ul>
          ) : <Empty>No lookups yet.</Empty>}
        </section>
      </div>
    </div>
  );
}

// ================================================================ Availability
type Person = {id: string; name: string; role: string; status: 'AVAILABLE' | 'BUSY' | 'AWAY'; statusSince: string | null; lastSeen: string | null; openTickets: number; online: boolean; me: boolean};
type Presence = {people: Person[]; autoAssign: 'off' | 'round_robin' | 'least_busy'; unassignedOpen: number; onlineMinutes: number};
const STATUS_META: Record<Person['status'], {label: string; dot: string}> = {
  AVAILABLE: {label: 'Available', dot: 'bg-emerald-400'},
  BUSY: {label: 'Busy', dot: 'bg-amber-400'},
  AWAY: {label: 'Off', dot: 'bg-slate-500'},
};
const MODE_LABEL = {off: 'Off', round_robin: 'Round robin', least_busy: 'Least busy'} as const;

export function AvailabilityTab({ctx, onOpen}: {ctx: TabContext; onOpen: (tab: TabKey) => void}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const {data, error, loading, reload} = useResource<Presence>('staff-presence', key);
  const {busy, flash, setFlash, run} = useActions();
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(ctx.role) && !ctx.readOnly;
  const meRow = data?.people.find(person => person.me);
  const setStatus = (status: Person['status']) => void run('status', async () => {
    await api('staff-me', {method: 'PUT', body: {status}});
    setKey(value => value + 1);
    return `You are now ${STATUS_META[status].label}.`;
  });
  const assignNow = () => void run('assign', async () => {
    const result = await api<{assigned: Array<{no: number; staffName: string}>}>('staff-center/auto-assign/run', {method: 'POST', body: {}});
    setKey(value => value + 1);
    return result.assigned.length ? `Assigned ${result.assigned.length} ticket${result.assigned.length === 1 ? '' : 's'}.` : 'Nothing to assign: no unassigned tickets, or nobody is available and signed in.';
  });
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading availability…' : '');
  const counts = {online: data.people.filter(person => person.online && person.status !== 'AWAY').length, available: data.people.filter(person => person.online && person.status === 'AVAILABLE').length};
  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 p-3 xl:col-span-4`}>
        <h2 className="text-sm font-bold">My availability</h2>
        <p className="mb-2 text-xs text-slate-400">Automatic assignment only gives new tickets to people who are Available and signed in.</p>
        <FlashLine flash={flash} onClose={() => setFlash(null)} />
        <div role="radiogroup" aria-label="My availability" className="mt-1 grid grid-cols-3 gap-1.5">
          {(Object.keys(STATUS_META) as Person['status'][]).map(status => (
            <button key={status} type="button" role="radio" aria-checked={meRow?.status === status} disabled={busy !== null} onClick={() => setStatus(status)}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-sm font-semibold ${meRow?.status === status ? 'border-violet-500 bg-violet-600/30 text-white' : 'border-[#1b3b59] text-slate-300 hover:bg-white/5'}`}>
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${STATUS_META[status].dot}`} />{STATUS_META[status].label}
            </button>
          ))}
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-white/[.03] p-2"><dt className="text-[11px] text-slate-400">Online</dt><dd className="text-xl font-bold">{counts.online}</dd></div>
          <div className="rounded-lg bg-white/[.03] p-2"><dt className="text-[11px] text-slate-400">Available</dt><dd className="text-xl font-bold">{counts.available}</dd></div>
          <div className="rounded-lg bg-white/[.03] p-2"><dt className="text-[11px] text-slate-400">Unassigned</dt><dd className="text-xl font-bold">{data.unassignedOpen}</dd></div>
        </dl>
        <div className="mt-3 rounded-lg border border-white/10 p-2.5 text-sm">
          <p className="flex items-center justify-between gap-2"><span className="font-semibold">Automatic assignment</span><Pill tone={data.autoAssign === 'off' ? 'slate' : 'green'}>{MODE_LABEL[data.autoAssign]}</Pill></p>
          <p className="mt-1 text-xs text-slate-400">{data.autoAssign === 'off' ? 'Tickets wait in the queue until someone picks them up.' : 'Checked every minute: each unassigned ticket goes to an available, signed-in Support Staff member.'}</p>
          {isAdmin ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" disabled={busy !== null || data.autoAssign === 'off' || !data.unassignedOpen} onClick={assignNow} className={primary}><Wand2 aria-hidden="true" className="h-3.5 w-3.5" /> Assign now</button>
              <button type="button" onClick={() => onOpen('settings')} className={ghost}>Change in Settings</button>
            </div>
          ) : null}
        </div>
      </section>
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="Who's working" detail={`“Online” means signed in within the last ${data.onlineMinutes} minutes.`} />
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className={tableHead}><tr><th className={th}>Name</th><th className={th}>Status</th><th className={th}>Last seen</th><th className={`${th} text-right`}>Open tickets</th></tr></thead>
          <tbody>{data.people.map(person => (
            <tr key={person.id} className="border-b border-white/5 last:border-0">
              <td className={td}><span className="font-semibold">{person.name}</span>{person.me ? <span className="ml-1.5 text-xs text-violet-300">(you)</span> : null}<span className="block text-xs text-slate-400">{person.role === 'STAFF' ? 'Support Staff' : 'Administrator'}</span></td>
              <td className={td}><span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${STATUS_META[person.status].dot}`} />{STATUS_META[person.status].label}</span>{person.online ? <span className="ml-2 text-[11px] text-emerald-300">online</span> : null}</td>
              <td className={`${td} text-xs text-slate-300`}>{relativeTime(person.lastSeen)}</td>
              <td className={`${td} text-right font-semibold`}>{person.openTickets}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
    </div>
  );
}

// ================================================================ Coaching
type Feedback = {id: string; staffId: string; staffName?: string; authorName: string; kind: 'goal' | 'note' | 'praise'; body: string; dueOn: string | null; doneAt: string | null; acknowledgedAt: string | null; createdAt: string};
type SatisfactionReport = {days: number; team: {up: number; down: number; percent: number | null}; people: Array<{staffId: string | null; name: string; up: number; down: number; percent: number | null}>; comments: Array<{ticketId: string; no: number | null; rating: number; comment: string; createdAt: string; staffName: string | null}>};
const KIND_META = {goal: {label: 'Goal', tone: 'violet'}, note: {label: 'Note', tone: 'slate'}, praise: {label: 'Praise', tone: 'green'}} as const;

function FeedbackItem({item, actions}: {item: Feedback; actions?: React.ReactNode}): React.JSX.Element {
  return (
    <li className={`rounded-lg border px-3 py-2 ${item.kind === 'goal' && !item.doneAt ? 'border-violet-400/30 bg-violet-500/[.06]' : 'border-white/10 bg-white/[.02]'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5"><Pill tone={KIND_META[item.kind].tone}>{KIND_META[item.kind].label}</Pill>{item.staffName ? <span className="text-xs font-semibold">{item.staffName}</span> : null}{item.doneAt ? <Pill tone="green"><CircleCheck aria-hidden="true" className="h-3 w-3" />Done</Pill> : null}</span>
        {actions}
      </div>
      <p className="mt-1 whitespace-pre-wrap text-sm">{item.body}</p>
      <p className="mt-0.5 text-[11px] text-slate-400">{item.authorName} · {relativeTime(item.createdAt)}{item.dueOn ? ` · due ${day(item.dueOn)}` : ''}{item.acknowledgedAt && !item.doneAt ? ' · seen' : ''}</p>
    </li>
  );
}

export function CoachingTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(ctx.role) && !ctx.readOnly;
  return isAdmin ? <ManageCoaching ctx={ctx} /> : <MyCoaching />;
}

function MyCoaching(): React.JSX.Element {
  const [key, setKey] = useState(0);
  const {data, error, loading, reload} = useResource<{feedback: Feedback[]; satisfaction: {up: number; down: number; percent: number | null; days: number}}>('my-feedback', key);
  const {busy, flash, setFlash, run} = useActions();
  const act = (item: Feedback, action: 'ack' | 'done') => void run(item.id, async () => {
    await api(`my-feedback/${item.id}/${action}`, {method: 'POST'});
    setKey(value => value + 1);
    return action === 'done' ? 'Goal marked done.' : 'Marked as seen.';
  });
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading coaching…' : '');
  const goals = data.feedback.filter(item => item.kind === 'goal');
  const others = data.feedback.filter(item => item.kind !== 'goal');
  const controls = (item: Feedback) => (
    <span className="flex gap-1.5">
      {item.kind === 'goal' && !item.doneAt ? <button type="button" disabled={busy !== null} onClick={() => act(item, 'done')} className={primary}><Check aria-hidden="true" className="h-3.5 w-3.5" /> Mark done</button> : null}
      {!item.acknowledgedAt ? <button type="button" disabled={busy !== null} onClick={() => act(item, 'ack')} className={ghost}><CheckCheck aria-hidden="true" className="h-3.5 w-3.5" /> Seen</button> : null}
    </span>
  );
  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="My goals and feedback" detail="Set by your administrators. Mark goals done when you reach them." />
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {data.feedback.length ? (
          <div className="grid gap-3 px-3 pb-3">
            {goals.length ? <div><h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-violet-300">Goals</h3><ul className="space-y-1.5">{goals.map(item => <FeedbackItem key={item.id} item={item} actions={controls(item)} />)}</ul></div> : null}
            {others.length ? <div><h3 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-violet-300">Notes and praise</h3><ul className="space-y-1.5">{others.map(item => <FeedbackItem key={item.id} item={item} actions={controls(item)} />)}</ul></div> : null}
          </div>
        ) : <Empty>No goals or feedback yet.</Empty>}
      </section>
      <section className={`${panel} min-w-0 p-3 xl:col-span-4`}>
        <h2 className="text-sm font-bold">My customer satisfaction</h2>
        <p className="mb-2 text-xs text-slate-400">From customers’ ratings of requests you solved.</p>
        <Satisfaction {...data.satisfaction} />
      </section>
    </div>
  );
}

function ManageCoaching({ctx}: {ctx: TabContext}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const [days, setDays] = useState(90);
  const [staffFilter, setStaffFilter] = useState('');
  const list = useResource<{feedback: Feedback[]}>(`staff-center/feedback${staffFilter ? `?staffId=${encodeURIComponent(staffFilter)}` : ''}`, key);
  const ratings = useResource<SatisfactionReport>(`staff-center/satisfaction?days=${days}`);
  const {busy, flash, setFlash, run} = useActions();
  const people = useMemo(() => (ctx.directory?.users ?? []).filter(user => ['STAFF', 'ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(String(user.role).toUpperCase()) && user.email !== ctx.selfEmail), [ctx.directory, ctx.selfEmail]);
  const [draft, setDraft] = useState<{staffId: string; kind: Feedback['kind']; body: string; dueOn: string}>({staffId: '', kind: 'goal', body: '', dueOn: ''});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.staffId || !draft.body.trim()) return;
    void run('add', async () => {
      await api('staff-center/feedback', {method: 'POST', body: {staffId: draft.staffId, kind: draft.kind, body: draft.body.trim(), dueOn: draft.kind === 'goal' && draft.dueOn ? draft.dueOn : undefined}});
      setDraft(current => ({...current, body: '', dueOn: ''}));
      setKey(value => value + 1);
      return 'Saved. They will see it under Coaching.';
    });
  };
  const remove = (item: Feedback) => {
    if (!window.confirm('Remove this item?')) return;
    void run(item.id, async () => { await api(`staff-center/feedback/${item.id}`, {method: 'DELETE'}); setKey(value => value + 1); return 'Removed.'; });
  };
  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 xl:col-span-7`}>
        <Header title="Goals and feedback" detail="Staff see these under Coaching and can mark goals done.">
          <select value={staffFilter} onChange={event => setStaffFilter(event.target.value)} className={field} aria-label="Show feedback for">
            <option value="">Everyone</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}
          </select>
        </Header>
        <form onSubmit={submit} className="grid gap-1.5 border-b border-white/10 px-3 pb-3 sm:grid-cols-[1fr_auto_auto]">
          <select value={draft.staffId} onChange={event => setDraft({...draft, staffId: event.target.value})} className={field} aria-label="Staff member" required>
            <option value="">Choose a staff member…</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}
          </select>
          <select value={draft.kind} onChange={event => setDraft({...draft, kind: event.target.value as Feedback['kind']})} className={field} aria-label="Type">
            <option value="goal">Goal</option><option value="note">Note</option><option value="praise">Praise</option>
          </select>
          <input type="date" value={draft.dueOn} disabled={draft.kind !== 'goal'} onChange={event => setDraft({...draft, dueOn: event.target.value})} className={field} aria-label="Goal due date" />
          <textarea value={draft.body} onChange={event => setDraft({...draft, body: event.target.value})} maxLength={1000} rows={2} placeholder={draft.kind === 'goal' ? 'e.g. Keep first replies under 2 hours this month' : 'Your message'} className={`${field} sm:col-span-3`} aria-label="Message" />
          <button type="submit" disabled={!draft.staffId || !draft.body.trim() || busy !== null} className={`${primary} justify-self-end sm:col-span-3`}><Send aria-hidden="true" className="h-3.5 w-3.5" /> Save</button>
        </form>
        <div className="px-3 pt-2"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {list.error ? <ErrorLine message={list.error} onRetry={list.reload} /> : (list.data?.feedback ?? []).length ? (
          <ul className="space-y-1.5 p-3">{list.data!.feedback.map(item => <FeedbackItem key={item.id} item={item} actions={<button type="button" disabled={busy !== null} onClick={() => remove(item)} className="rounded p-1 text-slate-400 hover:bg-white/10" aria-label="Remove"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>} />)}</ul>
        ) : <Empty>No goals or feedback yet.</Empty>}
      </section>
      <section className={`${panel} min-w-0 xl:col-span-5`}>
        <Header title="Customer satisfaction" detail="Thumbs up / down from customers on solved requests.">
          <select value={days} onChange={event => setDays(Number(event.target.value))} className={field} aria-label="Period">
            <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option>
          </select>
        </Header>
        {ratings.error ? <ErrorLine message={ratings.error} onRetry={ratings.reload} /> : ratings.data ? (
          <div className="px-3 pb-3">
            <Satisfaction {...ratings.data.team} days={ratings.data.days} />
            {ratings.data.people.length ? (
              <table className="mt-3 w-full text-sm"><thead className={tableHead}><tr><th className="py-1.5">Staff</th><th className="py-1.5 text-right">👍</th><th className="py-1.5 text-right">👎</th><th className="py-1.5 text-right">Satisfied</th></tr></thead>
                <tbody>{ratings.data.people.map(row => <tr key={row.staffId ?? 'none'} className="border-b border-white/5 last:border-0"><td className="py-1.5">{row.name}</td><td className="py-1.5 text-right">{row.up}</td><td className="py-1.5 text-right">{row.down}</td><td className="py-1.5 text-right font-semibold">{row.percent === null ? '—' : `${row.percent}%`}</td></tr>)}</tbody></table>
            ) : null}
            {ratings.data.comments.length ? (
              <><h3 className="mt-3 text-[11px] font-bold uppercase tracking-wide text-violet-300">Recent comments</h3>
                <ul className="mt-1 space-y-1">{ratings.data.comments.map(comment => <li key={comment.ticketId} className="rounded-lg bg-white/[.03] px-2.5 py-1.5 text-xs"><span className="mr-1">{comment.rating > 0 ? '👍' : '👎'}</span>“{comment.comment}”<span className="block text-slate-400">{comment.staffName ?? 'Unassigned'} · {relativeTime(comment.createdAt)}</span></li>)}</ul></>
            ) : null}
          </div>
        ) : <p className="px-3 pb-3 text-sm text-slate-400">Loading…</p>}
      </section>
    </div>
  );
}

// ================================================================ Access Reviews
type ReviewRow = {id: string; name: string; email: string; team: string | null; suspended: boolean; permissions: string[]; lastReviewedAt: string | null; lastDecision: string | null; lastReviewer: string | null; dueAt: string; daysLeft: number; state: 'ok' | 'due' | 'overdue'};
type ReviewsResponse = {periodDays: number; graceDays: number; autoRemove: boolean; removedNow: number; canReview: boolean; people: ReviewRow[]; history: Array<{id: string; staffName: string; reviewerName: string; decision: string; permissions: string[]; note: string | null; createdAt: string}>};
type Onboarding = {checklist: {items: Array<{key: string; label: string; done: boolean; auto: boolean}>; done: number; total: number}; review: {lastReviewedAt: string | null; lastDecision: string | null; dueAt: string; state: 'ok' | 'due' | 'overdue'; periodDays: number} | null};
const reviewPill = (state: ReviewRow['state'], daysLeft: number) => (
  <Pill tone={state === 'overdue' ? 'red' : state === 'due' ? 'amber' : 'green'}>{state === 'overdue' ? `Overdue ${-daysLeft}d` : state === 'due' ? `Due in ${daysLeft}d` : `OK · ${daysLeft}d`}</Pill>
);
const DECISION_LABEL: Record<string, string> = {confirmed: 'Confirmed', revoked: 'Access removed', auto_revoked: 'Removed automatically'};

export function ReviewsTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  if (ctx.readOnly || !['ADMIN', 'SUPER_ADMIN'].includes(ctx.role)) return <MyReview />;
  return <ManageReviews />;
}

function MyReview(): React.JSX.Element {
  const {data, error, loading, reload} = useResource<Onboarding>('my-onboarding');
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading…' : '');
  const review = data.review;
  return (
    <section className={`${panel} max-w-2xl p-4`}>
      <h2 className="text-sm font-bold">My access review</h2>
      <p className="mt-1 text-sm text-slate-300">A Super Admin re-confirms every staff member’s department permissions{review ? ` every ${review.periodDays} days` : ' regularly'}. Permissions that are not re-confirmed in time can be removed automatically; ask a Super Admin if your review is overdue.</p>
      {review ? (
        <dl className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-white/[.03] p-2.5"><dt className="text-[11px] text-slate-400">Last reviewed</dt><dd className="font-semibold">{review.lastReviewedAt ? day(review.lastReviewedAt) : 'Not yet'}</dd>{review.lastDecision ? <dd className="text-xs text-slate-400">{DECISION_LABEL[review.lastDecision] ?? review.lastDecision}</dd> : null}</div>
          <div className="rounded-lg bg-white/[.03] p-2.5"><dt className="text-[11px] text-slate-400">Next review due</dt><dd className="font-semibold">{day(review.dueAt)}</dd></div>
          <div className="rounded-lg bg-white/[.03] p-2.5"><dt className="text-[11px] text-slate-400">Status</dt><dd className="mt-0.5"><Pill tone={review.state === 'overdue' ? 'red' : review.state === 'due' ? 'amber' : 'green'}>{review.state === 'overdue' ? 'Overdue' : review.state === 'due' ? 'Due soon' : 'Up to date'}</Pill></dd></div>
        </dl>
      ) : <p className="mt-3 text-sm text-slate-400">Access reviews apply to Support Staff accounts; administrators are reviewed by the Super Admin directly.</p>}
    </section>
  );
}

function ManageReviews(): React.JSX.Element {
  const [key, setKey] = useState(0);
  const {data, error, loading, reload} = useResource<ReviewsResponse>('staff-center/access-reviews', key);
  const {busy, flash, setFlash, run} = useActions();
  const decide = (row: ReviewRow, decision: 'confirm' | 'revoke') => {
    if (decision === 'revoke' && !window.confirm(`Remove all department permissions from ${row.name}?`)) return;
    void run(row.id, async () => {
      await api(`staff-center/access-reviews/${row.id}`, {method: 'POST', body: {decision}});
      setKey(value => value + 1);
      return decision === 'confirm' ? `${row.name}'s access confirmed.` : `${row.name}'s department permissions removed.`;
    });
  };
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading access reviews…' : '');
  const due = data.people.filter(row => row.state !== 'ok').length;
  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="Access reviews" detail={`Every ${data.periodDays} days a Super Admin re-confirms each staff member's department permissions. ${data.autoRemove ? `Unconfirmed permissions are removed ${data.graceDays} days after the due date.` : 'Automatic removal is off.'}`}>
          {due ? <Pill tone="amber">{due} due</Pill> : <Pill tone="green">All up to date</Pill>}
        </Header>
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {data.removedNow ? <p role="status" className="mx-3 mb-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-100">{data.removedNow} lapsed review{data.removedNow === 1 ? '' : 's'}: those permissions were just removed.</p> : null}
        {!data.canReview ? <p className="mx-3 mb-2 rounded-lg border border-sky-400/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-100">Only a Super Admin can complete a review. You can see what is due.</p> : null}
        {data.people.length ? (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className={tableHead}><tr><th className={th}>Staff</th><th className={th}>Permissions</th><th className={th}>Last review</th><th className={th}>Due</th><th className={`${th} text-right`}>Review</th></tr></thead>
            <tbody>{data.people.map(row => (
              <tr key={row.id} className="border-b border-white/5 last:border-0">
                <td className={td}><p className="font-semibold">{row.name}</p><p className="text-xs text-slate-400">{row.team ?? 'No department'}{row.suspended ? ' · suspended' : ''}</p></td>
                <td className={td}>{row.permissions.length ? <span className="flex flex-wrap gap-1">{row.permissions.map(permission => <Pill key={permission} tone="violet">{permission}</Pill>)}</span> : <span className="text-xs text-slate-400">Support only</span>}</td>
                <td className={`${td} text-xs`}>{row.lastReviewedAt ? <><p>{day(row.lastReviewedAt)}</p><p className="text-slate-400">{DECISION_LABEL[row.lastDecision ?? ''] ?? row.lastDecision} · {row.lastReviewer}</p></> : <span className="text-slate-400">Never</span>}</td>
                <td className={td}>{reviewPill(row.state, row.daysLeft)}</td>
                <td className={`${td} text-right`}>
                  <span className="inline-flex gap-1.5">
                    <button type="button" disabled={!data.canReview || busy !== null} onClick={() => decide(row, 'confirm')} className={primary} title={data.canReview ? undefined : 'Super Admin only'}><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" /> Confirm</button>
                    <button type="button" disabled={!data.canReview || busy !== null || !row.permissions.length} onClick={() => decide(row, 'revoke')} className={danger}><X aria-hidden="true" className="h-3.5 w-3.5" /> Remove</button>
                  </span>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>No Support Staff accounts to review.</Empty>}
      </section>
      <section className={`${panel} min-w-0 xl:col-span-4`}>
        <Header title="Review history" />
        {data.history.length ? (
          <ul className="max-h-[28rem] divide-y divide-white/5 overflow-y-auto">{data.history.map(item => (
            <li key={item.id} className="px-3 py-1.5 text-sm">
              <p className="flex items-center justify-between gap-2"><span className="font-semibold">{item.staffName}</span><Pill tone={item.decision === 'confirmed' ? 'green' : 'red'}>{DECISION_LABEL[item.decision] ?? item.decision}</Pill></p>
              <p className="text-xs text-slate-400">{item.reviewerName} · {relativeTime(item.createdAt)}{item.permissions?.length ? ` · ${item.permissions.join(', ')}` : ''}</p>
            </li>
          ))}</ul>
        ) : <Empty>No reviews yet.</Empty>}
      </section>
    </div>
  );
}

// ================================================================ On/Offboarding
type ChecklistItem = {key: string; label: string; done: boolean; auto: boolean};
type LifecycleResponse = {people: Array<{id: string; name: string; email: string; role: string; team: string | null; suspended: boolean; items: ChecklistItem[]; done: number; total: number}>; manualItems: Record<string, string>; offboarded: Array<{id: string; name: string; byName: string; at: string; detail: {cardsRevoked?: number; sessionsRevoked?: number; ticketsReassigned?: number; reason?: string | null}}>};

function Checklist({items, onToggle, disabled}: {items: ChecklistItem[]; onToggle?: (item: ChecklistItem) => void; disabled?: boolean}): React.JSX.Element {
  return (
    <ul className="grid gap-1 sm:grid-cols-2">
      {items.map(item => (
        <li key={item.key} className="flex items-center gap-2 text-sm">
          {!item.auto && onToggle ? (
            <input type="checkbox" checked={item.done} disabled={disabled} onChange={() => onToggle(item)} aria-label={item.label} className="h-4 w-4 accent-violet-500" />
          ) : item.done ? <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" /> : <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full border border-slate-500" />}
          <span className={item.done ? 'text-slate-200' : 'text-slate-400'}>{item.label}</span>
          {item.auto ? <span className="text-[10px] text-slate-500">auto</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function LifecycleTab({ctx, onOpen}: {ctx: TabContext; onOpen: (tab: TabKey) => void}): React.JSX.Element {
  if (ctx.readOnly || !['ADMIN', 'SUPER_ADMIN'].includes(ctx.role)) return <MyOnboarding onOpen={onOpen} />;
  return <ManageLifecycle ctx={ctx} />;
}

function MyOnboarding({onOpen}: {onOpen: (tab: TabKey) => void}): React.JSX.Element {
  const {data, error, loading, reload} = useResource<Onboarding>('my-onboarding');
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading…' : '');
  const {items, done, total} = data.checklist;
  return (
    <section className={`${panel} max-w-3xl p-4`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">My onboarding</h2>
        <span className="text-sm font-semibold">{done} of {total} done</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Onboarding progress"><div className="h-full rounded-full bg-violet-500" style={{width: `${(done / total) * 100}%`}} /></div>
      <div className="mt-3"><Checklist items={items} /></div>
      <p className="mt-3 text-xs text-slate-400">Items marked “auto” tick themselves. Turn on MFA in your security settings; an administrator issues your ID card, sets your permissions and department, and confirms training.</p>
      <button type="button" onClick={() => onOpen('idcards')} className={`${ghost} mt-2`}>View my ID card</button>
    </section>
  );
}

function ManageLifecycle({ctx}: {ctx: TabContext}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const {data, error, loading, reload} = useResource<LifecycleResponse>('staff-center/lifecycle', key);
  const {busy, flash, setFlash, run} = useActions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [offboard, setOffboard] = useState<{id: string; name: string} | null>(null);
  const [form, setForm] = useState({reassignTo: '', reason: '', confirm: false});
  const isSuperAdmin = ctx.role === 'SUPER_ADMIN';
  const toggle = (person: {id: string}, item: ChecklistItem) => void run(`${person.id}-${item.key}`, async () => {
    await api(`staff-center/lifecycle/${person.id}/check`, {method: 'POST', body: {item: item.key, done: !item.done}});
    setKey(value => value + 1);
    return undefined;
  });
  const submitOffboard = (event: FormEvent) => {
    event.preventDefault();
    if (!offboard || !form.confirm) return;
    void run('offboard', async () => {
      const result = await api<{cardsRevoked: number; sessionsRevoked: number; ticketsReassigned: number}>(`staff-center/offboard/${offboard.id}`, {method: 'POST', body: {confirm: true, reassignTo: form.reassignTo || undefined, reason: form.reason.trim() || undefined}});
      setOffboard(null); setForm({reassignTo: '', reason: '', confirm: false});
      setKey(value => value + 1); ctx.onChanged();
      return `${offboard.name} offboarded: account suspended, permissions cleared, ${result.cardsRevoked} ID card(s) revoked, ${result.sessionsRevoked} session(s) signed out, ${result.ticketsReassigned} open ticket(s) ${form.reassignTo ? 'reassigned' : 'returned to the queue'}.`;
    });
  };
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Loading…' : '');
  const active = data.people.filter(person => !person.suspended);
  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 xl:col-span-8`}>
        <Header title="Onboarding" detail="Each person's checklist. Most items tick themselves from real data; training and policy are confirmed here." />
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        <ul className="divide-y divide-white/5">
          {data.people.map(person => (
            <li key={person.id}>
              <div className="flex flex-wrap items-center gap-3 px-3 py-2">
                <button type="button" aria-expanded={openId === person.id} onClick={() => setOpenId(openId === person.id ? null : person.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className="min-w-0 flex-1"><span className="font-semibold">{person.name}</span>{person.suspended ? <span className="ml-2"><Pill tone="red">Suspended</Pill></span> : null}<span className="block truncate text-xs text-slate-400">{person.email} · {person.team ?? 'No department'}</span></span>
                  <span className="w-32"><span className="block text-right text-xs text-slate-300">{person.done}/{person.total}</span><span className="mt-0.5 block h-1.5 overflow-hidden rounded-full bg-white/10"><span className={`block h-full rounded-full ${person.done === person.total ? 'bg-emerald-400' : 'bg-violet-500'}`} style={{width: `${(person.done / person.total) * 100}%`}} /></span></span>
                  <ChevronDown aria-hidden="true" className={`h-4 w-4 text-slate-400 transition-transform ${openId === person.id ? 'rotate-180' : ''}`} />
                </button>
                {!person.suspended && person.email !== ctx.selfEmail && (person.role === 'STAFF' || isSuperAdmin) ? (
                  <button type="button" onClick={() => { setOffboard({id: person.id, name: person.name}); setForm({reassignTo: '', reason: '', confirm: false}); }} className={danger}><UserMinus aria-hidden="true" className="h-3.5 w-3.5" /> Offboard</button>
                ) : null}
              </div>
              {openId === person.id ? <div className="border-t border-white/5 bg-[#05111f]/50 px-3 py-2.5"><Checklist items={person.items} onToggle={item => toggle(person, item)} disabled={busy !== null} /></div> : null}
            </li>
          ))}
        </ul>
      </section>
      <div className="grid min-w-0 content-start gap-2 xl:col-span-4">
        {offboard ? (
          <form onSubmit={submitOffboard} className={`${panel} border-rose-400/40 p-3`}>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-rose-200"><UserMinus aria-hidden="true" className="h-4 w-4" /> Offboard {offboard.name}</h2>
            <p className="mt-1 text-xs text-slate-300">In one step: suspend the account, clear department permissions, revoke ID cards, sign out every session, and hand over open tickets.</p>
            <label className="mt-2 block text-xs text-slate-300">Give open tickets to
              <select value={form.reassignTo} onChange={event => setForm({...form, reassignTo: event.target.value})} className={`${field} mt-1 w-full`}>
                <option value="">Nobody: return them to the queue</option>
                {active.filter(person => person.id !== offboard.id).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
            <label className="mt-2 block text-xs text-slate-300">Reason (optional)
              <input value={form.reason} onChange={event => setForm({...form, reason: event.target.value})} maxLength={300} className={`${field} mt-1 w-full`} />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={form.confirm} onChange={event => setForm({...form, confirm: event.target.checked})} /> I understand this removes {offboard.name}’s access immediately.</label>
            <div className="mt-2 flex justify-end gap-1.5">
              <button type="button" onClick={() => setOffboard(null)} className={ghost}>Cancel</button>
              <button type="submit" disabled={!form.confirm || busy !== null} className={danger}><UserMinus aria-hidden="true" className="h-3.5 w-3.5" /> Offboard now</button>
            </div>
          </form>
        ) : null}
        <section className={panel}>
          <Header title="Recently offboarded" />
          {data.offboarded.length ? (
            <ul className="divide-y divide-white/5">{data.offboarded.map(row => (
              <li key={`${row.id}-${row.at}`} className="px-3 py-1.5 text-sm">
                <p className="font-semibold">{row.name}</p>
                <p className="text-xs text-slate-400">{row.byName} · {relativeTime(row.at)} · {row.detail?.ticketsReassigned ?? 0} tickets handed over{row.detail?.reason ? ` · ${row.detail.reason}` : ''}</p>
              </li>
            ))}</ul>
          ) : <Empty>Nobody has been offboarded yet.</Empty>}
        </section>
      </div>
    </div>
  );
}

// ================================================================ Announcements
type Announcement = {id: string; title: string; body: string; tone: 'info' | 'warning' | 'success'; authorName: string; createdAt: string; expiresAt: string | null; readAt?: string | null; archivedAt?: string | null; reads?: number; readers?: Array<{name: string; readAt: string}>};
const TONE_CLASS = {
  info: 'border-sky-400/40 bg-sky-500/10 text-sky-50',
  warning: 'border-amber-400/40 bg-amber-500/10 text-amber-50',
  success: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-50',
} as const;

/** The newest unread announcement, shown above the sections until it is marked read. */
export function AnnouncementBanner({reloadKey, onOpen}: {reloadKey: number; onOpen: (tab: TabKey) => void}): React.JSX.Element | null {
  const [key, setKey] = useState(0);
  const {data} = useResource<{announcements: Announcement[]; unread: number}>('my-announcements', `${reloadKey}-${key}`);
  const first = data?.announcements.find(item => !item.readAt);
  if (!first) return null;
  const markRead = () => { void api(`my-announcements/${first.id}/read`, {method: 'POST'}).then(() => setKey(value => value + 1)).catch(() => {}); };
  return (
    <div role="status" className={`flex flex-wrap items-start gap-2 rounded-xl border px-3 py-2 text-sm ${TONE_CLASS[first.tone]}`}>
      <Megaphone aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1"><p className="font-semibold">{first.title}</p><p className="line-clamp-2 text-xs opacity-90">{first.body}</p></div>
      {data && data.unread > 1 ? <button type="button" onClick={() => onOpen('announcements')} className="rounded-md border border-white/20 px-2 py-0.5 text-xs! hover:bg-white/10">+{data.unread - 1} more</button> : null}
      <button type="button" onClick={markRead} className="rounded-md bg-white/15 px-2 py-0.5 text-xs! font-semibold hover:bg-white/25">Mark read</button>
    </div>
  );
}

export function AnnouncementsTab({ctx}: {ctx: TabContext}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(ctx.role) && !ctx.readOnly;
  const mine = useResource<{announcements: Announcement[]; unread: number}>('my-announcements', key);
  const all = useResource<{announcements: Announcement[]; audience: number}>(isAdmin ? 'staff-center/announcements' : null, key);
  const {busy, flash, setFlash, run} = useActions();
  const [draft, setDraft] = useState({title: '', body: '', tone: 'info' as Announcement['tone'], expiresInDays: '7'});
  const [openId, setOpenId] = useState<string | null>(null);
  const post = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.title.trim() || !draft.body.trim()) return;
    void run('post', async () => {
      await api('staff-center/announcements', {method: 'POST', body: {title: draft.title.trim(), body: draft.body.trim(), tone: draft.tone, expiresInDays: draft.expiresInDays ? Number(draft.expiresInDays) : undefined}});
      setDraft({title: '', body: '', tone: 'info', expiresInDays: '7'});
      setKey(value => value + 1);
      return 'Announcement posted. Staff see it at the top of Staff User Mgt.';
    });
  };
  const read = (item: Announcement) => void run(item.id, async () => { await api(`my-announcements/${item.id}/read`, {method: 'POST'}); setKey(value => value + 1); return undefined; });
  const archive = (item: Announcement) => {
    if (!window.confirm(`Archive “${item.title}”? Staff will no longer see it.`)) return;
    void run(item.id, async () => { await api(`staff-center/announcements/${item.id}/archive`, {method: 'POST'}); setKey(value => value + 1); return 'Archived.'; });
  };

  return (
    <div className="grid gap-2 xl:grid-cols-12">
      <section className={`${panel} min-w-0 ${isAdmin ? 'xl:col-span-5' : 'xl:col-span-12'}`}>
        <Header title="Announcements for staff" detail={mine.data ? `${mine.data.unread} unread` : undefined} />
        <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
        {mine.error ? <ErrorLine message={mine.error} onRetry={mine.reload} /> : (mine.data?.announcements ?? []).length ? (
          <ul className="space-y-1.5 p-3">{mine.data!.announcements.map(item => (
            <li key={item.id} className={`rounded-lg border px-3 py-2 ${item.readAt ? 'border-white/10 bg-white/[.02]' : TONE_CLASS[item.tone]}`}>
              <p className="flex items-center justify-between gap-2 font-semibold">{item.title}{!item.readAt ? <button type="button" disabled={busy !== null} onClick={() => read(item)} className="rounded-md bg-white/15 px-2 py-0.5 text-xs! font-semibold hover:bg-white/25">Mark read</button> : <span className="text-[11px] font-normal text-slate-400">Read</span>}</p>
              <p className="mt-0.5 whitespace-pre-wrap text-sm">{item.body}</p>
              <p className="mt-0.5 text-[11px] text-slate-400">{item.authorName} · {relativeTime(item.createdAt)}{item.expiresAt ? ` · until ${day(item.expiresAt)}` : ''}</p>
            </li>
          ))}</ul>
        ) : <Empty>No announcements right now.</Empty>}
      </section>
      {isAdmin ? (
        <section className={`${panel} min-w-0 xl:col-span-7`}>
          <Header title="Post and track" detail={all.data ? `Read receipts out of ${all.data.audience} active staff accounts.` : undefined} />
          <form onSubmit={post} className="grid gap-1.5 border-b border-white/10 px-3 pb-3 sm:grid-cols-[1fr_auto_auto]">
            <input value={draft.title} onChange={event => setDraft({...draft, title: event.target.value})} maxLength={120} placeholder="Title" className={field} aria-label="Title" />
            <select value={draft.tone} onChange={event => setDraft({...draft, tone: event.target.value as Announcement['tone']})} className={field} aria-label="Style"><option value="info">Information</option><option value="warning">Important</option><option value="success">Good news</option></select>
            <select value={draft.expiresInDays} onChange={event => setDraft({...draft, expiresInDays: event.target.value})} className={field} aria-label="Show for"><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option><option value="">Until archived</option></select>
            <textarea value={draft.body} onChange={event => setDraft({...draft, body: event.target.value})} maxLength={2000} rows={3} placeholder="Message" className={`${field} sm:col-span-3`} aria-label="Message" />
            <button type="submit" disabled={!draft.title.trim() || !draft.body.trim() || busy !== null} className={`${primary} justify-self-end sm:col-span-3`}><Megaphone aria-hidden="true" className="h-3.5 w-3.5" /> Post announcement</button>
          </form>
          {all.error ? <ErrorLine message={all.error} onRetry={all.reload} /> : (all.data?.announcements ?? []).length ? (
            <ul className="divide-y divide-white/5">{all.data!.announcements.map(item => (
              <li key={item.id} className={item.archivedAt ? 'opacity-60' : ''}>
                <div className="flex items-center gap-2 px-3 py-2">
                  <button type="button" aria-expanded={openId === item.id} onClick={() => setOpenId(openId === item.id ? null : item.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{item.title}</span><span className="text-xs text-slate-400">{relativeTime(item.createdAt)}{item.archivedAt ? ' · archived' : item.expiresAt ? ` · until ${day(item.expiresAt)}` : ''}</span></span>
                    <Pill tone={all.data && item.reads! >= all.data.audience ? 'green' : 'slate'}><CheckCheck aria-hidden="true" className="h-3 w-3" />{item.reads}/{all.data?.audience}</Pill>
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 text-slate-400 transition-transform ${openId === item.id ? 'rotate-180' : ''}`} />
                  </button>
                  {!item.archivedAt ? <button type="button" disabled={busy !== null} onClick={() => archive(item)} className={ghost} aria-label={`Archive ${item.title}`}><Archive aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
                </div>
                {openId === item.id ? (
                  <div className="border-t border-white/5 bg-[#05111f]/50 px-3 py-2 text-xs">
                    <p className="mb-1.5 whitespace-pre-wrap text-sm">{item.body}</p>
                    <p className="font-semibold text-slate-300">Read by</p>
                    {item.readers?.length ? <ul className="mt-0.5 grid gap-0.5 sm:grid-cols-2">{item.readers.map(reader => <li key={`${reader.name}-${reader.readAt}`} className="text-slate-300">{reader.name} <span className="text-slate-500">· {relativeTime(reader.readAt)}</span></li>)}</ul> : <p className="text-slate-400">Nobody yet.</p>}
                  </div>
                ) : null}
              </li>
            ))}</ul>
          ) : <Empty>No announcements posted yet.</Empty>}
        </section>
      ) : null}
    </div>
  );
}

// ================================================================ Activity Alerts
type Alert = {key: string; kind: 'lookups' | 'device' | 'hours'; severity: 'serious' | 'warning' | 'info'; staffId: string; staffName: string; title: string; detail: string; at: string; acknowledgedAt: string | null};
const ALERT_META = {
  lookups: {label: 'Customer lookups', Icon: Search},
  device: {label: 'New device', Icon: ShieldAlert},
  hours: {label: 'Outside hours', Icon: BellRing},
} as const;

export function AlertsTab({ctx, onOpen}: {ctx: TabContext; onOpen: (tab: TabKey) => void}): React.JSX.Element {
  const [key, setKey] = useState(0);
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(ctx.role);
  const {data, error, loading, reload} = useResource<{alerts: Alert[]; open: number; thresholds: {lookupAlertPerHour: number; workHoursStart: number; workHoursEnd: number; workTimezone: string}}>(isAdmin ? 'staff-center/alerts' : null, key);
  const {busy, flash, setFlash, run} = useActions();
  const [show, setShow] = useState<'open' | 'all'>('open');
  if (!isAdmin) return <section className={`${panel} p-4 text-sm text-slate-300`}>Activity alerts are visible to administrators.</section>;
  const ack = (keys: string[]) => void run('ack', async () => {
    await api('staff-center/alerts/ack', {method: 'POST', body: {keys}});
    setKey(value => value + 1);
    return `${keys.length} alert${keys.length === 1 ? '' : 's'} acknowledged.`;
  });
  if (error) return <section className={panel}><ErrorLine message={error} onRetry={reload} /></section>;
  if (!data) return loadingBox(loading ? 'Checking staff activity…' : '');
  const rows = data.alerts.filter(alert => show === 'all' || !alert.acknowledgedAt);
  const openKeys = data.alerts.filter(alert => !alert.acknowledgedAt).map(alert => alert.key);
  return (
    <section className={panel}>
      <Header title="Activity alerts" detail={`Last 7 days. Lookups: ${data.thresholds.lookupAlertPerHour}+ in an hour · working hours ${data.thresholds.workHoursStart}:00–${data.thresholds.workHoursEnd}:00 (${data.thresholds.workTimezone}) · sign-ins from a new browser and address.`}>
        <div role="group" aria-label="Show" className="flex rounded-lg border border-[#1b3b59] p-0.5 text-xs">
          {(['open', 'all'] as const).map(value => <button key={value} type="button" aria-pressed={show === value} onClick={() => setShow(value)} className={`rounded-md px-2 py-0.5 ${show === value ? 'bg-violet-600 text-white' : 'text-slate-300'}`}>{value === 'open' ? `Open (${data.open})` : 'All'}</button>)}
        </div>
        {!ctx.readOnly ? <button type="button" disabled={!openKeys.length || busy !== null} onClick={() => ack(openKeys)} className={ghost}><CheckCheck aria-hidden="true" className="h-3.5 w-3.5" /> Acknowledge all</button> : null}
        <button type="button" onClick={() => onOpen('settings')} className={ghost}>Thresholds</button>
      </Header>
      <div className="px-3"><FlashLine flash={flash} onClose={() => setFlash(null)} /></div>
      {rows.length ? (
        <ul className="divide-y divide-white/5">{rows.map(alert => {
          const {Icon, label} = ALERT_META[alert.kind];
          return (
            <li key={alert.key} className={`flex items-start gap-3 px-3 py-2 ${alert.acknowledgedAt ? 'opacity-60' : ''}`}>
              <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${alert.severity === 'serious' ? 'bg-rose-500/20 text-rose-300' : alert.severity === 'warning' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/20 text-sky-300'}`}><Icon aria-hidden="true" className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm"><span className="font-semibold">{alert.staffName}</span>: {alert.title}</p>
                <p className="truncate text-xs text-slate-400">{label} · {when(alert.at)} · {alert.detail}</p>
              </div>
              {alert.acknowledgedAt ? <span className="text-[11px] text-slate-400">Acknowledged</span> : !ctx.readOnly ? <button type="button" disabled={busy !== null} onClick={() => ack([alert.key])} className={ghost}><Check aria-hidden="true" className="h-3.5 w-3.5" /> Acknowledge</button> : null}
            </li>
          );
        })}</ul>
      ) : <Empty>{show === 'open' ? 'No open alerts. Staff activity looks normal.' : 'No alerts in the last 7 days.'}</Empty>}
    </section>
  );
}

export const EXTRA_TAB_ICONS = {customers: ClipboardList, availability: CircleCheck, coaching: MessageSquareText, reviews: ShieldCheck, lifecycle: UserMinus, announcements: Megaphone, alerts: ShieldAlert} as const;

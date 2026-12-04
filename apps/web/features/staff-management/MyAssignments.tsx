'use client';

/**
 * My Assignments (staff workspace): the signed-in person's own support work, from GET /operations/my-assignments.
 * Tickets assigned to them, what they received and solved in the period, response and resolution times against the
 * organisation's targets, open work ordered by what is overdue or due soonest, and where their tickets come from.
 * Nothing here shows anyone else's tickets; the team-wide report is on the admin page.
 */
import Link from 'next/link';
import {useState} from 'react';
import {AlarmClock, ArrowUpRight, CheckCheck, CircleAlert, Clock3, Inbox, ListTodo, MessageSquareReply, RefreshCw, Timer, TrendingUp, Zap} from 'lucide-react';
import type {ElementType} from 'react';
import {DailyChart, Empty, ErrorLine, Pill, ghost, panel, useResource} from './StaffTabs';
import {formatWhen} from './staff-data';

type OpenTicket = {
  id: string; no: number | null; subject: string; category: string; priority: string; status: string; createdAt: string; updatedAt: string | null;
  escalated: boolean; awaitingReply: boolean; ageHours: number; overdue: boolean; dueInHours: number;
};
type MyAssignmentsResponse = {
  days: number;
  targets: {firstResponseHours: number; resolutionHours: number};
  totals: {received: number; resolved: number; open: number; overdue: number; awaitingReply: number; escalated: number; actions: number; unassignedOpen: number};
  rates: {avgFirstResponseHours: number | null; avgResolutionHours: number | null; firstResponseOnTarget: number | null; resolutionOnTarget: number | null; resolutionRate: number | null};
  open: OpenTicket[];
  recentlyResolved: Array<{id: string; no: number | null; subject: string; category: string; priority: string; resolvedAt: string; resolutionHours: number}>;
  byCategory: Array<{name: string; value: number}>;
  byPriority: Array<{name: string; value: number}>;
  series: Array<{day: string; received: number; resolved: number}>;
};

const duration = (value: number | null) => (value === null ? '—' : Math.abs(value) < 1 ? `${Math.round(Math.abs(value) * 60)}m` : Math.abs(value) < 48 ? `${Math.round(Math.abs(value) * 10) / 10}h` : `${Math.round(Math.abs(value) / 24)}d`);
const PRIORITY_TONE: Record<string, 'red' | 'amber' | 'violet' | 'slate'> = {URGENT: 'red', CRITICAL: 'red', HIGH: 'amber', MEDIUM: 'violet', NORMAL: 'slate', STANDARD: 'slate', LOW: 'slate'};
const label = (value: string) => value.replace(/[_-]+/g, ' ').replace(/^\w/, character => character.toUpperCase());
const queueLink = (subject: string) => `/staff/queue?tab=mine&q=${encodeURIComponent(subject.slice(0, 60))}`;

function Tile({icon: Icon, label: name, value, note, tone}: {icon: ElementType; label: string; value: string; note?: string; tone: string}): React.JSX.Element {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2.5 py-2">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${tone}`}><Icon aria-hidden="true" className="h-4.5 w-4.5" /></span>
      <span className="min-w-0">
        <span className="block text-xl font-bold leading-none tabular-nums">{value}</span>
        <span className="block truncate text-[11px] text-slate-300">{name}</span>
        {note ? <span className="block truncate text-[10px] text-slate-400">{note}</span> : null}
      </span>
    </div>
  );
}

/** Horizontal bars, one per category; the value sits right beside its label. */
function Bars({rows, color, empty}: {rows: Array<{name: string; value: number}>; color: string; empty: string}): React.JSX.Element {
  const max = Math.max(1, ...rows.map(row => row.value));
  if (!rows.length) return <p className="py-3 text-center text-xs text-slate-400">{empty}</p>;
  return (
    <ul className="space-y-1">
      {rows.slice(0, 6).map(row => (
        <li key={row.name} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-2 text-xs" title={`${label(row.name)}: ${row.value}`}>
          <span className="truncate text-right text-slate-200">{label(row.name)}</span>
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-white/5"><span className="block h-full rounded-full" style={{width: `${(row.value / max) * 100}%`, backgroundColor: color}} /></span>
          <span className="text-right font-semibold tabular-nums">{row.value}</span>
        </li>
      ))}
    </ul>
  );
}

export function MyAssignments(): React.JSX.Element {
  const [days, setDays] = useState(30);
  const [filter, setFilter] = useState<'all' | 'overdue' | 'reply'>('all');
  const {data, error, loading, reload} = useResource<MyAssignmentsResponse>(`my-assignments?days=${days}`);
  const totals = data?.totals;
  const rates = data?.rates;
  const open = (data?.open ?? []).filter(ticket => filter === 'all' || (filter === 'overdue' ? ticket.overdue : ticket.awaitingReply));
  const onTarget = (value: number | null | undefined) => (value === null || value === undefined ? undefined : `${value}% within target`);

  return (
    <div className={`flex flex-col gap-2 xl:gap-1.5 ${loading && data ? 'opacity-75' : ''}`}>
      <section className={`${panel} p-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">My Assignments</h2>
            <p className="text-xs text-slate-400">
              Your own support work only{data ? ` · tickets from the last ${data.days} days and everything still open · targets: first reply ${data.targets.firstResponseHours}h, resolution ${data.targets.resolutionHours}h` : ''}.
            </p>
          </div>
          <span className="flex flex-wrap items-center gap-2">
            <span role="radiogroup" aria-label="Period" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
              {[7, 30, 90].map(value => <button key={value} type="button" role="radio" aria-checked={days === value} onClick={() => setDays(value)} className={`rounded-md px-2.5 py-0.5 text-xs! font-semibold! ${days === value ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{value} days</button>)}
            </span>
            <button type="button" onClick={reload} disabled={loading} aria-label="Refresh my assignments" className={ghost}><RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
            <Link href="/staff/queue?tab=mine" className={ghost}><Inbox aria-hidden="true" className="h-3.5 w-3.5" /> Open my queue</Link>
          </span>
        </div>
        {error ? <ErrorLine message={error} onRetry={reload} /> : null}
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
          <Tile icon={Inbox} label="Tickets received" value={totals ? String(totals.received) : '—'} note={`in ${days} days`} tone="bg-sky-500/20 text-sky-300" />
          <Tile icon={CheckCheck} label="Issues solved" value={totals ? String(totals.resolved) : '—'} note={rates?.resolutionRate !== null && rates?.resolutionRate !== undefined ? `${rates.resolutionRate}% of received` : undefined} tone="bg-emerald-500/20 text-emerald-300" />
          <Tile icon={ListTodo} label="Open work" value={totals ? String(totals.open) : '—'} note={totals?.escalated ? `${totals.escalated} escalated` : 'assigned to you'} tone="bg-violet-500/20 text-violet-300" />
          <Tile icon={AlarmClock} label="Overdue" value={totals ? String(totals.overdue) : '—'} note="past a target" tone={totals?.overdue ? 'bg-rose-500/25 text-rose-300' : 'bg-slate-500/20 text-slate-300'} />
          <Tile icon={MessageSquareReply} label="Awaiting first reply" value={totals ? String(totals.awaitingReply) : '—'} tone={totals?.awaitingReply ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-500/20 text-slate-300'} />
          <Tile icon={Zap} label="Avg first reply" value={duration(rates?.avgFirstResponseHours ?? null)} note={onTarget(rates?.firstResponseOnTarget)} tone="bg-teal-500/20 text-teal-300" />
          <Tile icon={Timer} label="Avg resolution" value={duration(rates?.avgResolutionHours ?? null)} note={onTarget(rates?.resolutionOnTarget)} tone="bg-teal-500/20 text-teal-300" />
          <Tile icon={TrendingUp} label="Console actions" value={totals ? String(totals.actions) : '—'} note={`in ${days} days`} tone="bg-blue-500/20 text-blue-300" />
        </div>
      </section>

      <div className="grid gap-2 xl:grid-cols-12 xl:gap-1.5">
        <section className={`${panel} flex min-w-0 flex-col xl:col-span-8`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div>
              <h3 className="text-sm font-bold">My open work</h3>
              <p className="text-xs text-slate-400">Overdue first, then whatever is due soonest.</p>
            </div>
            <span role="radiogroup" aria-label="Filter" className="inline-flex rounded-lg border border-[#1b3b59] p-0.5">
              {([['all', `All ${totals?.open ?? ''}`], ['overdue', `Overdue ${totals?.overdue ?? ''}`], ['reply', `Needs first reply ${totals?.awaitingReply ?? ''}`]] as const).map(([key, text]) => (
                <button key={key} type="button" role="radio" aria-checked={filter === key} onClick={() => setFilter(key)} className={`rounded-md px-2 py-0.5 text-xs! font-semibold! ${filter === key ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'}`}>{text}</button>
              ))}
            </span>
          </div>
          <div className="min-h-0 max-h-[24rem] overflow-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <caption className="sr-only">Open tickets assigned to you</caption>
              <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
                <tr>{['Ticket', 'Priority', 'Status', 'Waiting', 'Due'].map(heading => <th key={heading} scope="col" className="px-3 py-2 font-semibold">{heading}</th>)}<th scope="col" className="px-3 py-2"><span className="sr-only">Open</span></th></tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {open.map(ticket => (
                  <tr key={ticket.id} className={ticket.overdue ? 'bg-rose-500/[.06]' : 'hover:bg-white/[.03]'}>
                    <td className="max-w-[20rem] px-3 py-1.5">
                      <span className="block truncate font-semibold">{ticket.no ? <span className="mr-1 text-slate-400">#{ticket.no}</span> : null}{ticket.subject}</span>
                      <span className="block text-xs text-slate-400">{label(ticket.category)}{ticket.escalated ? ' · escalated' : ''}</span>
                    </td>
                    <td className="px-3 py-1.5"><Pill tone={PRIORITY_TONE[ticket.priority] ?? 'slate'}>{label(ticket.priority.toLowerCase())}</Pill></td>
                    <td className="px-3 py-1.5 text-xs text-slate-200">{label(ticket.status)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums text-slate-300" title={formatWhen(ticket.createdAt)}>{duration(ticket.ageHours)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs">
                      {ticket.overdue
                        ? <span className="inline-flex items-center gap-1 font-semibold text-rose-300"><CircleAlert aria-hidden="true" className="h-3.5 w-3.5" />{ticket.awaitingReply ? 'Reply' : 'Resolution'} overdue {duration(ticket.dueInHours)}</span>
                        : <span className="inline-flex items-center gap-1 text-slate-300"><Clock3 aria-hidden="true" className="h-3.5 w-3.5" />{ticket.awaitingReply ? 'Reply' : 'Resolve'} in {duration(ticket.dueInHours)}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right"><Link href={queueLink(ticket.subject)} aria-label={`Open ${ticket.subject} in my queue`} className={`${ghost} px-2!`}><ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {open.length === 0 ? <Empty>{loading && !data ? 'Loading your work…' : filter === 'all' ? 'Nothing open is assigned to you. Nice work.' : 'Nothing matches this filter.'}</Empty> : null}
          </div>
          {totals?.unassignedOpen ? (
            <p className="border-t border-white/5 px-3 py-2 text-xs text-slate-300">
              {totals.unassignedOpen} open {totals.unassignedOpen === 1 ? 'ticket has' : 'tickets have'} nobody assigned. <Link href="/staff/queue" className="font-semibold text-sky-300 hover:text-sky-200">Pick one up in the queue</Link>
            </p>
          ) : null}
        </section>

        <div className="flex min-w-0 flex-col gap-2 xl:col-span-4 xl:gap-1.5">
          <section className={`${panel} p-3`}>
            <h3 className="mb-1 text-sm font-bold">Received and solved per day</h3>
            {data ? <DailyChart series={data.series.map(point => ({day: point.day, assigned: point.received, resolved: point.resolved}))} /> : <div className="grid h-36 place-items-center text-xs text-slate-400">{loading ? 'Loading…' : ''}</div>}
          </section>
          <section className={`${panel} p-3`}>
            <h3 className="mb-1.5 text-sm font-bold">Tickets received by category</h3>
            <Bars rows={data?.byCategory ?? []} color="#38bdf8" empty="No tickets received in this period." />
            <h3 className="mb-1.5 mt-3 text-sm font-bold">Open work by priority</h3>
            <Bars rows={data?.byPriority ?? []} color="#a78bfa" empty="No open work." />
          </section>
        </div>
      </div>

      <section className={`${panel} p-3`}>
        <h3 className="text-sm font-bold">Recently solved</h3>
        {data?.recentlyResolved.length ? (
          <ul className="mt-1.5 grid gap-1.5 md:grid-cols-2">
            {data.recentlyResolved.map(ticket => (
              <li key={ticket.id} className="flex items-center gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2.5 py-1.5 text-sm">
                <CheckCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{ticket.no ? <span className="mr-1 text-slate-400">#{ticket.no}</span> : null}{ticket.subject}</span>
                  <span className="block text-xs text-slate-400">{label(ticket.category)} · solved {formatWhen(ticket.resolvedAt)}</span>
                </span>
                <span className={`whitespace-nowrap text-xs tabular-nums ${data && ticket.resolutionHours <= data.targets.resolutionHours ? 'text-emerald-300' : 'text-amber-300'}`} title="Time from opened to solved">{duration(ticket.resolutionHours)}</span>
              </li>
            ))}
          </ul>
        ) : <Empty>{loading && !data ? 'Loading…' : 'Nothing solved in this period yet.'}</Empty>}
      </section>
    </div>
  );
}

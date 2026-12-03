'use client';

import {useCallback, useEffect, useState} from 'react';
import type {ElementType} from 'react';
import {ChevronRight, CircleX, Hourglass, Play, ShieldCheck, ShieldHalf, Zap} from 'lucide-react';
import {call} from './AutomationRowMenu';
import {formatWhen} from './automation-format';

export type Dashboard = {
  stats: {activeAutomations: number; activeTriggers: number; confirmedActions30d: number; pendingApprovals: number; failed30d: number; successRate: number | null};
  categories: Array<{label: string; count: number}>;
  active: Array<{source: 'workflow' | 'automation'; id: string; name: string; category: string}>;
  upcoming: Array<{id: string; name: string; schedule: {mode: 'daily' | 'weekly'; time: string; weekday?: number}}>;
  pendingApprovals: Array<{id: string; title: string; kind: string; deviceName: string | null; reason: string; expiresAt: string}>;
  failed: Array<{id: string; automation: string; errorMessage: string | null; at: string}>;
  activity: Array<{id: string; action: string; outcome: string; at: string; automation: string | null}>;
  recommendations: Array<{id: string; name: string; description: string; category: string}>;
  hasWorkflows: boolean;
};

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const COLOR: Record<string, string> = {'Security & Account': '#8b5cf6', 'Device Protection': '#c084fc', 'Cloud Storage & Backup': '#f43f5e', 'Family & Alerts': '#f59e0b', Other: '#2dd4bf'};
const OUTCOME = {SUCCESS: 'Success', DENIED: 'Refused', FAILED: 'Failed', PENDING_APPROVAL: 'Awaiting approval', UNAVAILABLE: 'Not available'} as Record<string, string>;
const eventName = (action: string) => action.replace(/^authorization\./, 'authorization ').replace(/^workflow\./, 'workflow ').replace(/[-_.]/g, ' ');

/** The personal dashboard data: counted by the service from this account's own records. */
export function useDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setData(await call<Dashboard>('/automation-dashboard')); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The dashboard is unavailable.'); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return {data, error, reload};
}

type Tone = {bubble: string; pill: string};
const TONES: Record<string, Tone> = {
  green: {bubble: 'bg-emerald-500/15 text-emerald-300', pill: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'},
  violet: {bubble: 'bg-violet-500/15 text-violet-300', pill: 'border-violet-400/40 bg-violet-500/10 text-violet-200'},
  amber: {bubble: 'bg-amber-500/15 text-amber-300', pill: 'border-amber-400/40 bg-amber-500/10 text-amber-300'},
  red: {bubble: 'bg-rose-500/15 text-rose-300', pill: 'border-rose-400/40 bg-rose-500/10 text-rose-300'},
  slate: {bubble: 'bg-slate-500/15 text-slate-300', pill: 'border-slate-400/40 bg-slate-500/10 text-slate-300'},
};

export function DashboardStats({data}: {data: Dashboard | null}): React.JSX.Element {
  const s = data?.stats;
  const cards: Array<{key: string; value: string; label: string; badge: string; tone: keyof typeof TONES; Icon: ElementType}> = [
    {key: 'active', value: s ? String(s.activeAutomations) : '–', label: 'Active Automations', badge: s?.activeAutomations ? 'Enabled' : 'None enabled', tone: s?.activeAutomations ? 'green' : 'slate', Icon: Zap},
    {key: 'triggers', value: s ? String(s.activeTriggers) : '–', label: 'Active Triggers', badge: 'In active workflows', tone: 'violet', Icon: ShieldHalf},
    {key: 'executed', value: s ? String(s.confirmedActions30d) : '–', label: 'Actions Confirmed', badge: 'Last 30 days', tone: 'green', Icon: Play},
    {key: 'approvals', value: s ? String(s.pendingApprovals) : '–', label: 'Pending Approvals', badge: s?.pendingApprovals ? 'Requires action' : 'Nothing waiting', tone: s?.pendingApprovals ? 'amber' : 'slate', Icon: Hourglass},
    {key: 'failed', value: s ? String(s.failed30d) : '–', label: 'Failed Executions', badge: s?.failed30d ? 'Review' : 'None', tone: s?.failed30d ? 'red' : 'slate', Icon: CircleX},
    {key: 'rate', value: s ? (s.successRate === null ? '—' : `${s.successRate}%`) : '–', label: 'Success Rate', badge: s?.successRate === null ? 'No runs yet' : 'Confirmed runs', tone: s?.successRate === null ? 'slate' : 'green', Icon: ShieldCheck},
  ];
  return (
    <section aria-label="Automation summary" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {cards.map(card => (
        <div key={card.key} className={`${panel} flex items-center gap-3 px-3 py-2`}>
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${TONES[card.tone].bubble}`}><card.Icon aria-hidden="true" className="h-5 w-5" /></span>
          <div className="min-w-0">
            <p className="text-2xl font-bold leading-none">{card.value}</p>
            <p className="mt-1 truncate text-[11px] text-slate-300">{card.label}</p>
            <span className={`mt-1 inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-semibold ${TONES[card.tone].pill}`}>{card.badge}</span>
          </div>
        </div>
      ))}
    </section>
  );
}

function Donut({total, categories}: {total: number; categories: Dashboard['categories']}): React.JSX.Element {
  const radius = 44; const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = total === 0 ? [] : categories.filter(item => item.count > 0).map(item => {
    const share = (item.count / total) * circumference;
    const segment = {label: item.label, length: Math.max(share - 2, 0.5), offset};
    offset += share;
    return segment;
  });
  return (
    <div className="relative h-[136px] w-[136px] shrink-0">
      <svg viewBox="0 0 120 120" role="img" aria-label={`${total} automations: ${categories.map(item => `${item.label} ${item.count}`).join(', ')}`} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#10233b" strokeWidth="12" />
        {segments.map(segment => <circle key={segment.label} cx="60" cy="60" r={radius} fill="none" stroke={COLOR[segment.label] ?? COLOR.Other} strokeWidth="12" strokeDasharray={`${segment.length} ${circumference - segment.length}`} strokeDashoffset={-segment.offset} />)}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center text-center"><span className="text-3xl font-bold leading-none">{total}</span><span className="text-[10px] text-slate-300">Automations</span></div>
    </div>
  );
}

export function DashboardOverview({data, id}: {data: Dashboard | null; id: string}): React.JSX.Element {
  const categories = data?.categories ?? [];
  const total = categories.reduce((sum, item) => sum + item.count, 0);
  return (
    <section aria-labelledby={id} className={`${panel} px-3 py-2 xl:col-span-4`}>
      <h2 id={id} className="text-sm font-bold">Automation Overview</h2>
      <div className="flex items-center gap-3">
        <Donut total={total} categories={categories} />
        <div aria-hidden="true" className="self-stretch border-l border-white/15" />
        <div className="min-w-0 flex-1">
          <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Automations by category</h3>
          {!data ? <p className="text-xs text-slate-400">Loading…</p> : (
            <ul className="space-y-1 text-xs">
              {categories.map(item => (
                <li key={item.label} className="grid grid-cols-[1fr_auto] items-center gap-3">
                  <span className="flex min-w-0 items-center gap-2 text-slate-200"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor: COLOR[item.label] ?? COLOR.Other}} /><span className="truncate">{item.label}</span></span>
                  <span className="shrink-0 text-right tabular-nums text-slate-300">{item.count} ({total ? Math.round((item.count / total) * 100) : 0}%)</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function nextRun(schedule: Dashboard['upcoming'][number]['schedule']): Date {
  const [hours, minutes] = schedule.time.split(':').map(Number);
  const now = new Date(); const next = new Date(now); next.setHours(hours, minutes, 0, 0);
  if (schedule.mode === 'daily') { if (next <= now) next.setDate(next.getDate() + 1); }
  else { next.setDate(next.getDate() + (((schedule.weekday ?? 1) - next.getDay() + 7) % 7)); if (next <= now) next.setDate(next.getDate() + 7); }
  return next;
}

function Card({title, action, children}: {title: string; action?: React.ReactNode; children: React.ReactNode}): React.JSX.Element {
  return (
    <section className={`${panel} flex flex-col p-3`}>
      <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold">{title}</h2>{action}</div>
      <div className="mt-2 flex-1">{children}</div>
    </section>
  );
}
const link = 'text-xs font-semibold text-sky-300 hover:text-sky-200';

/** Upcoming executions, pending approvals, failed executions and recent activity: the places a user acts from. */
export function DashboardLists({data, go}: {data: Dashboard | null; go: (tab: 'automations' | 'approvals' | 'history') => void}): React.JSX.Element {
  const empty = (text: string) => <p className="rounded-lg border border-dashed border-white/15 px-3 py-4 text-center text-xs text-slate-400">{text}</p>;
  return (
    <>
      <div className="xl:col-span-4">
        <Card title="Upcoming Executions" action={<button type="button" className={link} onClick={() => go('automations')}>Manage</button>}>
          {!data ? <p className="text-xs text-slate-400">Loading…</p> : data.upcoming.length === 0 ? empty('No scheduled workflows are active.') : (
            <ul className="space-y-1.5 text-xs">{data.upcoming.map(item => <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2.5 py-1.5"><span className="truncate font-semibold">{item.name}</span><span className="shrink-0 text-slate-300">{formatWhen(nextRun(item.schedule))}</span></li>)}</ul>
          )}
        </Card>
      </div>
      <div className="xl:col-span-4">
        <Card title="Pending Approvals" action={<button type="button" className={link} onClick={() => go('approvals')}>Review</button>}>
          {!data ? <p className="text-xs text-slate-400">Loading…</p> : data.pendingApprovals.length === 0 ? empty('Nothing needs your approval.') : (
            <ul className="space-y-1.5 text-xs">{data.pendingApprovals.map(item => <li key={item.id}><button type="button" onClick={() => go('approvals')} className="flex w-full items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/5 px-2.5 py-1.5 text-left hover:bg-amber-500/10"><span className="min-w-0"><span className="block truncate font-semibold">{item.title}</span><span className="block truncate text-slate-400">{item.reason}</span></span><ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" /></button></li>)}</ul>
          )}
        </Card>
      </div>
      <div className="xl:col-span-4">
        <Card title="Failed Executions" action={<button type="button" className={link} onClick={() => go('history')}>History</button>}>
          {!data ? <p className="text-xs text-slate-400">Loading…</p> : data.failed.length === 0 ? empty('No failed executions.') : (
            <ul className="space-y-1.5 text-xs">{data.failed.map(item => <li key={item.id}><button type="button" onClick={() => go('history')} className="flex w-full items-center justify-between gap-2 rounded-lg border border-rose-400/30 bg-rose-500/5 px-2.5 py-1.5 text-left hover:bg-rose-500/10"><span className="min-w-0"><span className="block truncate font-semibold">{item.automation}</span><span className="block truncate text-slate-400">{item.errorMessage ?? 'The execution failed.'}</span></span><span className="shrink-0 text-slate-400">{formatWhen(item.at)}</span></button></li>)}</ul>
          )}
        </Card>
      </div>
      <div className="xl:col-span-12">
        <Card title="Recent Activity" action={<button type="button" className={link} onClick={() => go('history')}>All activity</button>}>
          {!data ? <p className="text-xs text-slate-400">Loading…</p> : data.activity.length === 0 ? empty('Nothing has happened yet. Your automation events appear here.') : (
            <ul className="grid gap-1.5 text-xs md:grid-cols-2">{data.activity.map(item => <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/5 px-2.5 py-1.5"><span className="min-w-0 truncate"><strong className="capitalize">{eventName(item.action)}</strong>{item.automation ? <span className="text-slate-400"> · {item.automation}</span> : null}</span><span className="shrink-0 text-slate-400">{OUTCOME[item.outcome] ?? item.outcome} · {formatWhen(item.at)}</span></li>)}</ul>
          )}
        </Card>
      </div>
    </>
  );
}

export function Recommendations({data, onUse, onAll}: {data: Dashboard | null; onUse: (templateId: string) => void; onAll: () => void}): React.JSX.Element {
  return (
    <section className={`${panel} flex flex-1 flex-col p-3`}>
      <div className="flex items-center justify-between"><h2 className="text-sm font-bold">Recommended for You</h2><button type="button" onClick={onAll} className={link}>Browse templates</button></div>
      {!data ? <p className="mt-2 text-xs text-slate-400">Loading…</p> : data.recommendations.length === 0 ? <p className="mt-2 text-xs text-slate-400">You already use every template. Create a custom workflow any time.</p> : (
        <ul className="mt-2 grid flex-1 gap-2 sm:grid-cols-2">
          {data.recommendations.map(item => (
            <li key={item.id} className="flex">
              <button type="button" onClick={() => onUse(item.id)} className="flex w-full items-center gap-3 rounded-lg border border-[#1b3b59] bg-[#091f36] px-3 py-2 text-left hover:border-violet-400/60 hover:bg-white/5">
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{item.name}</span><span title={item.description} className="block truncate text-xs text-slate-400">{item.category}: {item.description}</span></span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

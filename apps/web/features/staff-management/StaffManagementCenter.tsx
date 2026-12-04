'use client';

import Link from 'next/link';
import {useCallback, useEffect, useId, useMemo, useRef, useState} from 'react';
import type {ElementType, KeyboardEvent} from 'react';
import {
  ArrowRight, Ban, Check, ChartColumn, CircleHelp, ClipboardList, EllipsisVertical, Fingerprint, IdCard, KeyRound, LayoutGrid, Layers, ListChecks, Lock,
  Network, Pause, Plus, RefreshCw, ScrollText, Search, Settings, ShieldCheck, TriangleAlert, UserCog, UserPlus, Users, UsersRound,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import StatTileChart from './StaffCharts';
import {useWorkspace} from '@/components/workspace-context';
import {getCurrentUser} from '@/lib/current-user';
import {
  ROLE_META, STAFF_TABS, buildStats, canManageStaff, donutArcs, filterStaff, formatWhen, relativeTime, staffActivities, staffOf, statCharts, summarizeStaff, teamRows,
} from './staff-data';
import type {ActivityKind, AuditEvent, DirectoryResponse, StaffRole, StaffStat, StatKey, TabKey, Tone} from './staff-data';

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const ghostButton = 'inline-flex items-center gap-1.5 rounded-lg border border-[#1b3b59] bg-[#07192d] px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-white/10';
/** Administration pages (Users & Teams, Audit Logs) exist only in the admin workspace, so the staff workspace never offers them. */
function useStaffView(): boolean {
  return useWorkspace().kind === 'staff';
}
const MANAGE_HREF = '/admin/users'; // Users & Teams: invitations, roles, department permissions, teams and suspension already live here.

// Full class strings (not built from the tone name) so Tailwind can see them.
const TONE: Record<Tone, {bubble: string; pill: string}> = {
  green: {bubble: 'bg-emerald-500/15 text-emerald-300', pill: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'},
  violet: {bubble: 'bg-violet-500/15 text-violet-300', pill: 'border-violet-400/40 bg-violet-500/10 text-violet-200'},
  amber: {bubble: 'bg-amber-500/15 text-amber-300', pill: 'border-amber-400/40 bg-amber-500/10 text-amber-300'},
  red: {bubble: 'bg-rose-500/15 text-rose-300', pill: 'border-rose-400/40 bg-rose-500/10 text-rose-300'},
  blue: {bubble: 'bg-sky-500/15 text-sky-300', pill: 'border-sky-400/40 bg-sky-500/10 text-sky-300'},
  teal: {bubble: 'bg-teal-500/15 text-teal-300', pill: 'border-teal-400/40 bg-teal-500/10 text-teal-300'},
};

const STAT_ICON: Record<StatKey, ElementType> = {total: UsersRound, active: ShieldCheck, suspended: Pause, assigned: IdCard, pending: ListChecks, mfa: Fingerprint};
const TAB_ICON: Record<TabKey, ElementType> = {overview: LayoutGrid, directory: Network, roles: ShieldCheck, assignments: Layers, performance: ChartColumn, access: Lock, idcards: IdCard, settings: Settings};
const ACTIVITY_ICON: Record<ActivityKind, {icon: ElementType; tone: Tone}> = {
  invite: {icon: UserPlus, tone: 'violet'}, role: {icon: UserCog, tone: 'violet'}, revoke: {icon: Ban, tone: 'red'}, team: {icon: Users, tone: 'blue'}, mfa: {icon: Fingerprint, tone: 'green'}, other: {icon: ClipboardList, tone: 'blue'},
};
const STATUS_TONE: Record<'Success' | 'Warning' | 'Failed', Tone> = {Success: 'green', Warning: 'amber', Failed: 'red'};

type Load =
  | {state: 'loading'}
  | {state: 'ready'; directory: DirectoryResponse; events: AuditEvent[]; activityAvailable: boolean; at: number}
  | {state: 'forbidden'}
  | {state: 'error'; message: string};

async function fetchJson(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`/api/operations/${path}`, {cache: 'no-store', signal});
  if (response.status === 401) {
    // This page lives in two workspaces (/admin/staff and /staff/staff-management), so return to whichever one asked.
    window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`);
    throw Object.assign(new Error('Sign in to continue.'), {status: 401});
  }
  const body = (await response.json().catch(() => ({error: 'The server returned an invalid response.'}))) as {error?: string};
  if (!response.ok) throw Object.assign(new Error(body?.error || `The request failed (${response.status}).`), {status: response.status});
  return body;
}

function initials(name: string, email: string): string {
  const source = (name && name !== 'Customer' ? name : email).trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
}

export default function StaffManagementCenter(): React.JSX.Element {
  // Hook order matters to the render checks that drive this component: role, load, tab, query, reloadKey.
  const [role, setRole] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({state: 'loading'});
  const [tab, setTab] = useState<TabKey>('overview');
  const [query, setQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const staffView = useStaffView();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => { setRole(getCurrentUser().role); }, []);
  const allowed = role !== null && canManageStaff(role);
  const denied = role !== null && !canManageStaff(role);

  useEffect(() => {
    if (!allowed) return undefined; // a non-administrator never triggers a request
    const controller = new AbortController();
    // Refetch keeps the frame: a refresh leaves the current figures up (dimmed) until the new ones arrive.
    setLoad(previous => (previous.state === 'ready' ? previous : {state: 'loading'}));
    setRefreshing(true);
    void (async () => {
      try {
        const [directory, audit] = await Promise.all([
          fetchJson('directory', controller.signal),
          fetchJson('audit-logs?days=30&size=100', controller.signal).catch(() => null), // the activity feed is optional
        ]);
        if (controller.signal.aborted) return;
        const shaped = directory as Partial<DirectoryResponse>;
        if (!Array.isArray(shaped?.users)) throw new Error('The staff directory returned an unexpected response.');
        const events = (audit as {events?: AuditEvent[]} | null)?.events;
        setLoad({
          state: 'ready',
          directory: {users: shaped.users, teams: Array.isArray(shaped.teams) ? shaped.teams : [], invites: Array.isArray(shaped.invites) ? shaped.invites : []},
          events: Array.isArray(events) ? events : [],
          activityAvailable: Array.isArray(events),
          at: Date.now(),
        });
        setRefreshing(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        setRefreshing(false);
        const status = (error as {status?: number}).status;
        if (status === 403) setLoad({state: 'forbidden'});
        else setLoad({state: 'error', message: error instanceof Error ? error.message : 'The staff directory could not be loaded.'});
      }
    })();
    return () => controller.abort();
  }, [allowed, reloadKey]);

  const ready = load.state === 'ready' ? load : null;
  const now = ready?.at ?? 0;
  const staff = useMemo(() => (ready ? staffOf(ready.directory.users) : []), [ready]);
  const summary = useMemo(() => summarizeStaff(ready?.directory.users ?? [], ready?.directory.invites ?? [], now), [ready, now]);
  const stats = useMemo(() => buildStats(summary), [summary]);
  const activities = useMemo(() => staffActivities(ready?.events ?? []), [ready]);
  const visibleStaff = useMemo(() => filterStaff(staff, query), [staff, query]);
  const teams = useMemo(() => teamRows(ready?.directory.users ?? [], ready?.directory.teams ?? []), [ready]);
  const activeTab = STAFF_TABS.find(item => item.key === tab) ?? STAFF_TABS[0];
  const refresh = useCallback(() => setReloadKey(value => value + 1), []);
  const charts = useMemo(() => (ready ? statCharts(ready.directory.users, ready.directory.invites, ready.directory.teams, now) : null), [ready, now]);
  // Live: refresh every minute while the tab is visible, and on return to the tab after a minute away.
  const loadedAt = ready?.at ?? null;
  useEffect(() => {
    if (!allowed) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible' && loadedAt !== null && Date.now() - loadedAt > 60_000) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [allowed, refresh, loadedAt]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = STAFF_TABS.length - 1;
    let next = index;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    setTab(STAFF_TABS[next].key);
    tabRefs.current[next]?.focus();
  };

  const shell = (children: React.ReactNode) => (
    <AppShell
      backgroundClassName="bg-[#031426] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-2.5 p-3 xl:h-screen xl:max-w-none xl:gap-1.5 xl:overflow-hidden xl:px-4 xl:py-2">
      {children}
    </AppShell>
  );

  if (denied || load.state === 'forbidden') {
    return shell(
      <section role="alert" className={`${panel} mx-auto mt-10 max-w-lg px-6 py-10 text-center`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-500/15 text-rose-300">
          <Lock aria-hidden="true" className="h-6 w-6" />
        </span>
        <h1 className="mt-3 text-xl font-bold">Staff Management is restricted</h1>
        <p className="mt-1.5 text-sm text-slate-300">Only administrators can view and manage staff accounts. If you need access, ask a Super Admin.</p>
        <Link href="/dashboard" className="mt-4 inline-flex rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">Back to Dashboard</Link>
      </section>,
    );
  }

  const loading = load.state === 'loading';
  const updatedAt = ready ? formatWhen(new Date(ready.at).toISOString()).replace('Today, ', '') : null;

  return shell(
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-3 xl:flex-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
            <UsersRound aria-hidden="true" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight">Staff Management Center</h1>
              <span role="status" className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${loading ? 'border-slate-500/40 bg-slate-500/10 text-slate-300' : load.state === 'error' ? 'border-rose-400/40 bg-rose-400/10 text-rose-300' : 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'}`}>
                {loading ? 'Loading…' : load.state === 'error' ? 'Unavailable' : `Live data · updated ${updatedAt}`}
              </span>
            </div>
            <p className="text-xs text-slate-400 xl:truncate">Manage staff accounts, roles, access, assignments, and performance across iSaveCloud.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href={staffView ? '/staff/knowledge' : '/support'} className={ghostButton}>
            <CircleHelp aria-hidden="true" className="h-4 w-4" /> Help
          </Link>
          {staffView ? null : (
            <>
            <Link href="/admin/users" className={ghostButton}><Users aria-hidden="true" className="h-4 w-4" /> Users &amp; Teams</Link>
            <Link href="/admin/automation" className={ghostButton}><ArrowRight aria-hidden="true" className="h-4 w-4" /> Workflows</Link>
            <Link href="/admin/analytics" className={ghostButton}><ChartColumn aria-hidden="true" className="h-4 w-4" /> Reports</Link>
            <Link href="/admin/admin-center" className={ghostButton}><LayoutGrid aria-hidden="true" className="h-4 w-4" /> Admin Center</Link>
            <Link href="/admin/audit" className={ghostButton}>
            <ScrollText aria-hidden="true" className="h-4 w-4" /> Audit Logs
          </Link>
            </>
          )}
          <button type="button" onClick={refresh} disabled={loading || refreshing} aria-label="Refresh staff data" title="Refreshes automatically every minute" className={`${ghostButton} px-2.5 disabled:opacity-50`}>
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
          {staffView ? null : (
            <Link href={MANAGE_HREF} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(124,58,237,.3)] hover:bg-violet-500">
            <Plus aria-hidden="true" className="h-4 w-4" /> Add Staff
          </Link>
          )}
        </div>
      </header>

      {load.state === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          <span className="flex items-center gap-2"><TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" /> {load.message}</span>
          <button type="button" onClick={refresh} className="rounded-md border border-rose-300/40 px-2.5 py-1 text-xs! font-semibold! hover:bg-white/10">Try again</button>
        </div>
      ) : null}

      <section aria-label="Staff summary" aria-busy={loading} className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {stats.map((stat: StaffStat) => {
          const Icon = STAT_ICON[stat.key];
          const unknown = !ready;
          return (
            <div key={stat.key} className={`${panel} flex flex-col px-2.5 py-1.5 motion-safe:transition-opacity ${refreshing && ready ? 'opacity-80' : ''}`}>
              <div className="flex items-center gap-2.5">
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${TONE[unknown ? 'blue' : stat.tone].bubble}`}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-xl font-bold leading-none">{unknown ? '—' : stat.value}</p>
                <p className="mt-0.5 truncate text-[11px] text-slate-300">{stat.label}</p>
                <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold ${unknown ? 'border-slate-500/40 bg-slate-500/10 text-slate-300' : TONE[stat.tone].pill}`}>
                  {unknown ? (loading ? 'Loading' : 'Unavailable') : stat.badge}
                </span>
              </div>
              </div>
              {charts ? (
                <StatTileChart chart={charts[stat.key]} label={stat.label} />
              ) : (
                <span aria-hidden="true" className={`mt-auto block h-px w-full pt-0 ${loading ? 'animate-pulse bg-slate-600' : 'bg-slate-700/60'}`} />
              )}
            </div>
          );
        })}
      </section>

      <div role="tablist" aria-label="Staff management sections" className="flex gap-1.5 overflow-x-auto pb-0.5">
        {STAFF_TABS.map((item, index) => {
          const Icon = TAB_ICON[item.key];
          const selected = item.key === tab;
          return (
            <button
              key={item.key}
              ref={element => { tabRefs.current[index] = element; }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.key}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(item.key)}
              onKeyDown={event => onTabKeyDown(event, index)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1 text-[13px]! font-medium! ${
                selected ? 'border-violet-500 bg-violet-600 text-white' : 'border-[#1b3b59] bg-[#07192d] text-slate-300 hover:bg-white/10'
              }`}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} className="flex min-h-0 flex-1 flex-col xl:overflow-y-auto">
        {tab === 'overview' ? (
          <div className="grid gap-2 xl:grid-cols-12 xl:content-start xl:gap-1.5">
            <section aria-labelledby={`${baseId}-overview`} className={`${panel} p-2.5 xl:col-span-5`}>
              <h2 id={`${baseId}-overview`} className="text-sm font-bold">Staff Overview</h2>
              <div className="mt-2 flex items-center gap-5">
                <Donut total={summary.total} roles={summary.roles} />
                {/* One shared grid (rows are subgrids): role names right-aligned with their dot beside the counts, and the counts
                    and percentages in aligned columns, so every name sits next to its figure. */}
                <ul className="grid min-w-0 max-w-[20rem] flex-1 grid-cols-[minmax(0,1fr)_auto_2.75rem] gap-y-1 text-sm">
                  {summary.roles.map(item => (
                    <li key={item.role} className="col-span-3 grid grid-cols-subgrid items-center gap-x-2">
                      <span className="flex min-w-0 items-center justify-end gap-2 text-right text-slate-200">
                        <span className="truncate">{item.label}</span>
                        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor: item.color}} />
                      </span>
                      <span className="text-right font-semibold tabular-nums text-white">{item.count}</span>
                      <span className="text-right tabular-nums text-slate-400">{item.percent}%</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <section className={`${panel} relative overflow-hidden bg-[radial-gradient(ellipse_at_80%_40%,rgba(124,58,237,.35),transparent_60%)] p-3 xl:col-span-7`}>
              <div className="flex items-center justify-between gap-4">
                <div className="max-w-md">
                  <h2 className="text-xl font-bold leading-tight">Manage Your Team with Confidence</h2>
                  <p className="mt-1.5 text-sm text-slate-300">Create staff accounts, assign secure roles, monitor activity, and ensure compliance with iSaveCloud security policies.</p>
                  {staffView ? <p className="mt-3 text-xs text-slate-400">Staff accounts are managed by administrators.</p> : (
                    <Link href={MANAGE_HREF} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">
                    Add New Staff <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </Link>
                  )}
                </div>
                <HeroArt />
              </div>
            </section>

            <section aria-labelledby={`${baseId}-recent`} className={`${panel} flex flex-col xl:col-span-6`}>
              <div className="flex items-center justify-between px-2.5 pb-0.5 pt-2">
                <h2 id={`${baseId}-recent`} className="text-sm font-bold">Recent Staff Activities</h2>
                {staffView ? null : (
                  <Link href="/admin/audit" className="text-xs font-semibold text-sky-300 hover:text-sky-200">View All</Link>
                )}
              </div>
              {activities.length > 0 ? (
                <ul className="divide-y divide-white/5 pb-0.5">
                  {activities.map(item => {
                    const {icon: Icon, tone} = ACTIVITY_ICON[item.kind];
                    return (
                      <li key={item.id} className="flex items-center gap-2 px-2.5 py-[3px]">
                        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${TONE[tone].bubble}`}>
                          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1 leading-tight">
                          <p className="truncate text-xs font-semibold">{item.title}</p>
                          <p title={item.detail} className="truncate text-[10px] text-slate-400">{item.detail}</p>
                        </div>
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold ${TONE[STATUS_TONE[item.status]].pill}`}>
                          {item.status === 'Success' ? <Check aria-hidden="true" className="h-2.5 w-2.5" /> : <TriangleAlert aria-hidden="true" className="h-2.5 w-2.5" />}
                          {item.status}
                        </span>
                        <span className="hidden w-12 shrink-0 text-right text-[10px] leading-tight text-slate-400 xl:block 2xl:hidden">
                          {/* "Today, 01:29 AM" / "Dec 1, 11:41 PM": date on the first line, clock on the second, so it never splits mid-time. */}
                          {formatWhen(item.time).split(', ').map((part, index) => <span key={index} className="block whitespace-nowrap">{part}</span>)}
                        </span>
                        <span className="hidden w-[96px] shrink-0 text-right text-[10px] text-slate-400 2xl:block">{formatWhen(item.time)}</span>
                        {staffView ? null : (
                          <Link href="/admin/audit" aria-label={`Open ${item.title} in Audit Logs`} title="Open in Audit Logs" className="shrink-0 rounded-md p-0.5 text-slate-400 hover:bg-white/10 hover:text-white">
                          <EllipsisVertical aria-hidden="true" className="h-3.5 w-3.5" />
                        </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="grid flex-1 place-items-center px-4 py-4 text-center text-xs text-slate-400">
                  {loading ? 'Loading activity…' : ready && !ready.activityAvailable ? 'The activity feed is unavailable right now.' : 'No staff or access changes in the last 30 days.'}
                </p>
              )}
            </section>

            <div className="flex flex-col gap-2.5 xl:col-span-6 xl:gap-1.5">
              <section aria-labelledby={`${baseId}-quick`} className={`${panel} p-2`}>
                <h2 id={`${baseId}-quick`} className="text-sm font-bold">Quick Actions</h2>
                <ul className="mt-1.5 grid grid-cols-3 gap-1.5 lg:grid-cols-6">
                  <QuickAction icon={UserPlus} label="Add Staff" tone="violet" href={staffView ? undefined : MANAGE_HREF} adminOnly={staffView} />
                  <QuickAction icon={IdCard} label="Generate ID Card" tone="blue" unavailable="No staff ID-card generator exists yet" />
                  <QuickAction icon={KeyRound} label="Reset Password" tone="green" unavailable="No password-reset flow exists yet" />
                  <QuickAction icon={Fingerprint} label="Review MFA" tone="amber" href={staffView ? undefined : MANAGE_HREF} adminOnly={staffView} />
                  <QuickAction icon={UserCog} label="Assign Role" tone="red" href={staffView ? undefined : MANAGE_HREF} adminOnly={staffView} />
                  <QuickAction icon={Lock} label="Revoke Access" tone="blue" href={staffView ? undefined : MANAGE_HREF} adminOnly={staffView} />
                </ul>
              </section>

              <section aria-labelledby={`${baseId}-bars`} className={`${panel} p-2`}>
                <div className="flex items-center justify-between">
                  <h2 id={`${baseId}-bars`} className="text-sm font-bold">Staff by Role</h2>
                  <button type="button" onClick={() => setTab('directory')} className="text-xs! font-semibold! text-sky-300 hover:text-sky-200">View Details</button>
                </div>
                <ul className="mt-1 space-y-1">
                  {summary.roles.map(item => (
                    <li key={item.role} className="grid grid-cols-[150px_1fr_56px] items-center gap-2.5 text-xs">
                      <span className="truncate text-slate-200">{item.label}</span>
                      <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-white/5">
                        <span className="block h-full rounded-full" style={{width: `${item.percent}%`, backgroundColor: item.color}} />
                      </span>
                      <span className="text-right tabular-nums text-slate-300">{item.count} ({item.percent}%)</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        ) : tab === 'directory' ? (
          <DirectoryTable staff={visibleStaff} total={staff.length} query={query} onQuery={setQuery} now={now} loading={loading} />
        ) : tab === 'assignments' ? (
          <AssignmentsTable rows={teams.rows} unassigned={teams.unassigned} loading={loading} />
        ) : (
          <Placeholder tab={activeTab} />
        )}
      </div>
    </>,
  );
}

function Donut({total, roles}: {total: number; roles: ReadonlyArray<{role: StaffRole; label: string; color: string; count: number}>}): React.JSX.Element {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const arcs = donutArcs(roles.map(item => ({key: item.role, color: item.color, count: item.count})), radius);
  const label = `${total} staff: ${roles.map(item => `${item.label} ${item.count}`).join(', ')}`;
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#10233b" strokeWidth="12" />
        {arcs.map(arc => (
          <circle key={arc.key} cx="60" cy="60" r={radius} fill="none" stroke={arc.color} strokeWidth="12" strokeDasharray={`${arc.length} ${circumference - arc.length}`} strokeDashoffset={-arc.offset} />
        ))}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <span className="text-2xl font-bold leading-none">{total}</span>
        <span className="text-[10px] text-slate-300">Staff</span>
      </div>
    </div>
  );
}

/** Decorative: three people behind a shield. Pure SVG, so no photograph or image asset is needed. */
function HeroArt(): React.JSX.Element {
  const person = (x: number, tone: string, scale = 1) => (
    <g transform={`translate(${x} 0) scale(${scale})`}>
      <circle cx="0" cy="44" r="13" fill={tone} />
      <path d="M-26 100c0-22 11-34 26-34s26 12 26 34z" fill={tone} opacity=".85" />
    </g>
  );
  return (
    <svg viewBox="0 0 260 130" aria-hidden="true" focusable="false" className="hidden h-[112px] w-auto shrink-0 lg:block">
      <defs>
        <linearGradient id="staff-hero-glow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#3b82f6" />
        </linearGradient>
      </defs>
      <ellipse cx="130" cy="120" rx="112" ry="8" fill="#6d28d9" opacity=".35" />
      {person(60, '#334e7a', 0.95)}
      {person(200, '#3b3f7a', 0.95)}
      {person(130, '#4a5fa0', 1.1)}
      <path d="M130 52l24 9v15c0 15-10 24-24 30-14-6-24-15-24-30V61z" fill="url(#staff-hero-glow)" stroke="#c4b5fd" strokeWidth="1.5" />
      <path d="M119 80l8 8 15-17" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function QuickAction({icon: Icon, label, tone, href, unavailable, adminOnly}: {icon: ElementType; label: string; tone: Tone; href?: string; unavailable?: string; adminOnly?: boolean}): React.JSX.Element {
  const body = (
    <>
      <span className={`grid h-6 w-6 place-items-center rounded-md ${TONE[tone].bubble}`}>
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
      </span>
      {label}
    </>
  );
  const base = 'flex h-full w-full flex-col items-center gap-0.5 rounded-lg border border-[#1b3b59] bg-[#091f36] px-1 py-1 text-center text-[10px] font-medium leading-tight';
  return (
    <li>
      {href ? (
        <Link href={href} className={`${base} text-slate-200 hover:border-violet-400/60 hover:bg-white/5`}>{body}</Link>
      ) : (
        <button type="button" disabled title={adminOnly ? 'Only administrators can do this' : unavailable} aria-label={`${label} (${adminOnly ? 'administrators only' : 'not available yet'})`} className={`${base} cursor-not-allowed text-[10px]! font-medium! leading-tight! text-slate-500 opacity-60`}>{body}</button>
      )}
    </li>
  );
}

function DirectoryTable({staff, total, query, onQuery, now, loading}: {staff: ReturnType<typeof staffOf>; total: number; query: string; onQuery: (value: string) => void; now: number; loading: boolean}): React.JSX.Element {
  const staffView = useStaffView();
  const shown = staff.slice(0, 200);
  return (
    <section className={`${panel} flex flex-col xl:h-full`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="text-sm font-bold">Staff Directory <span className="ml-1 font-normal text-slate-400">{loading ? '' : `${staff.length} of ${total}`}</span></h2>
        <div className="flex items-center gap-2">
          <label className="relative block">
            <span className="sr-only">Search staff</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input value={query} onChange={event => onQuery(event.target.value)} placeholder="Search name, email, role or team" className="w-64 rounded-lg border border-[#1b3b59] bg-[#05111f] py-1.5 pl-8 pr-2 text-sm text-white placeholder:text-slate-500" />
          </label>
          {staffView ? null : (
            <Link href={MANAGE_HREF} className={ghostButton}>Manage in Users &amp; Teams</Link>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">Staff and administrator accounts</caption>
          <thead className="sticky top-0 bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
            <tr>
              {['Staff', 'Role', 'Team', 'MFA', 'Status', 'Last active'].map(heading => <th key={heading} scope="col" className="px-3 py-2 font-semibold">{heading}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {shown.map(user => (
              <tr key={user.id} className="hover:bg-white/[.03]">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-violet-500/20 text-xs font-bold text-violet-200">{initials(user.name, user.email)}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{user.name && user.name !== 'Customer' ? user.name : user.email}</span>
                      <span className="block truncate text-xs text-slate-400">{user.email}</span>
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2"><span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{backgroundColor: ROLE_META[user.role as StaffRole]?.color}} />{ROLE_META[user.role as StaffRole]?.label ?? user.role}</span></td>
                <td className="px-3 py-2 text-slate-300">{user.team ?? <span className="text-slate-500">Unassigned</span>}</td>
                <td className="px-3 py-2">{user.mfa ? <span className="inline-flex items-center gap-1 text-emerald-300"><Check aria-hidden="true" className="h-4 w-4" /> Enabled</span> : <span className="inline-flex items-center gap-1 text-rose-300"><TriangleAlert aria-hidden="true" className="h-4 w-4" /> Off</span>}</td>
                <td className="px-3 py-2"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${user.suspended ? TONE.red.pill : TONE.green.pill}`}>{user.suspended ? 'Suspended' : 'Active'}</span></td>
                <td className="px-3 py-2 text-slate-300">{relativeTime(user.lastActive, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? <p className="px-4 py-10 text-center text-sm text-slate-400">{loading ? 'Loading staff…' : query ? 'No staff match your search.' : 'There are no staff accounts yet.'}</p> : null}
        {staff.length > shown.length ? <p className="px-4 py-3 text-center text-xs text-slate-400">Showing the first {shown.length}. Narrow the search to see the rest.</p> : null}
      </div>
    </section>
  );
}

function AssignmentsTable({rows, unassigned, loading}: {rows: Array<{id: string; name: string; staffMembers: number}>; unassigned: number; loading: boolean}): React.JSX.Element {
  const staffView = useStaffView();
  return (
    <section className={`${panel} flex flex-col xl:h-full`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <h2 className="text-sm font-bold">Assignments <span className="ml-1 font-normal text-slate-400">{loading ? '' : `${unassigned} staff not in a team`}</span></h2>
        {staffView ? null : (
          <Link href={MANAGE_HREF} className={ghostButton}>Assign in Users &amp; Teams</Link>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Teams and the number of staff accounts assigned to each</caption>
          <thead className="bg-[#0a1f36] text-[11px] uppercase tracking-wide text-slate-400">
            <tr><th scope="col" className="px-3 py-2 font-semibold">Team</th><th scope="col" className="px-3 py-2 text-right font-semibold">Staff assigned</th></tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {rows.map(row => (
              <tr key={row.id}><td className="px-3 py-2 font-semibold">{row.name}</td><td className="px-3 py-2 text-right tabular-nums text-slate-300">{row.staffMembers}</td></tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="px-4 py-10 text-center text-sm text-slate-400">{loading ? 'Loading teams…' : 'No teams have been created yet. Create one in Users & Teams.'}</p> : null}
      </div>
    </section>
  );
}

function Placeholder({tab}: {tab: (typeof STAFF_TABS)[number]}): React.JSX.Element {
  const staffView = useStaffView();
  const Icon = TAB_ICON[tab.key];
  return (
    <section className={`${panel} grid place-items-center px-6 py-14 text-center xl:h-full`}>
      <div className="max-w-md">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
          <Icon aria-hidden="true" className="h-6 w-6" />
        </span>
        <h2 className="mt-3 text-lg font-bold">{tab.label}</h2>
        <p className="mt-1.5 text-sm text-slate-300">{tab.description}</p>
        {tab.note ? <p className="mt-3 text-xs text-slate-400">{tab.note}</p> : null}
        {tab.state === 'external' && !staffView ? (
          <Link href={MANAGE_HREF} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">
            Open Users &amp; Teams <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        ) : (
          <p className="mt-4 inline-flex rounded-full border border-slate-500/40 bg-slate-500/10 px-3 py-1 text-xs font-semibold text-slate-300">{tab.state === 'external' ? 'Managed by administrators' : 'Not available yet'}</p>
        )}
      </div>
    </section>
  );
}

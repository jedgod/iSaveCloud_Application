'use client';

/**
 * Staff User Management: staff identities, account status, roles, permissions and organisational assignments.
 * One component serves both workspaces:
 *  - /admin/staff                 administrators manage everything here;
 *  - /staff/staff-management      the staff sidebar's "Staff User Mgt": the same live data, read-only, pointing to the admin
 *                                 page (administrators) or explaining who to ask (staff).
 * The operations API decides what each role receives and may change; this page never widens that.
 */
import Link from 'next/link';
import {useCallback, useEffect, useId, useMemo, useRef, useState} from 'react';
import type {ElementType, KeyboardEvent} from 'react';
import {
  ArrowUpRight, BarChart3, Building2, CircleHelp, ClipboardCheck, Fingerprint, IdCard, Info, KeyRound, Layers, Lock, Pause, RefreshCw, ScrollText, Settings,
  ShieldCheck, TriangleAlert, UsersRound, Workflow,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import StatTileChart from './StaffCharts';
import {AccessTab, AssignmentsTab, IdCardsTab, PerformanceTab, RolesTab, SettingsTab} from './StaffTabs';
import type {SettingsResponse, TabContext} from './StaffTabs';
import {ActivityTab, ApprovalsTab, StaffDirectoryPanel} from './StaffUserMgt';
import {MyAssignments} from './MyAssignments';
import {AlertsTab, AnnouncementBanner, AnnouncementsTab, AvailabilityTab, CoachingTab, CustomersTab, EXTRA_TAB_ICONS, LifecycleTab, ReviewsTab} from './StaffExtras';
import {useResource} from './StaffTabs';
import type {IdCardData} from './IdCard';
import {useWorkspace} from '@/components/workspace-context';
import {getCurrentUser} from '@/lib/current-user';
import {STAFF_TABS, TAB_ALIASES, buildStats, canManageStaff, formatWhen, isPendingInvite, staffOf, statCharts, summarizeStaff} from './staff-data';
import type {AuditEvent, DirectoryResponse, StaffStat, StatKey, TabKey, Tone} from './staff-data';

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const ghostButton = 'inline-flex items-center gap-1.5 rounded-lg border border-[#1b3b59] bg-[#07192d] px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-white/10';
/** The admin page for this area; the staff workspace links here for administrators. */
const ADMIN_HREF = '/admin/staff';

function useStaffView(): boolean {
  return useWorkspace().kind === 'staff';
}

// Full class strings (not built from the tone name) so Tailwind can see them.
const TONE: Record<Tone, {bubble: string; pill: string}> = {
  green: {bubble: 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/30', pill: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'},
  violet: {bubble: 'bg-violet-500/20 text-violet-300 ring-violet-400/30', pill: 'border-violet-400/50 bg-violet-500/15 text-violet-200'},
  amber: {bubble: 'bg-amber-500/20 text-amber-300 ring-amber-400/30', pill: 'border-amber-400/50 bg-amber-500/15 text-amber-300'},
  red: {bubble: 'bg-rose-500/20 text-rose-300 ring-rose-400/30', pill: 'border-rose-400/50 bg-rose-500/15 text-rose-300'},
  blue: {bubble: 'bg-sky-500/20 text-sky-300 ring-sky-400/30', pill: 'border-sky-400/50 bg-sky-500/15 text-sky-300'},
  teal: {bubble: 'bg-teal-500/20 text-teal-300 ring-teal-400/30', pill: 'border-teal-400/50 bg-teal-500/15 text-teal-300'},
};

const STAT_ICON: Record<StatKey, ElementType> = {total: UsersRound, active: ShieldCheck, suspended: Pause, roles: Workflow, departments: Building2, mfa: Fingerprint};
const STAT_TAB: Partial<Record<StatKey, TabKey>> = {total: 'directory', active: 'directory', suspended: 'approvals', roles: 'roles', departments: 'departments', mfa: 'access'};
const TAB_ICON: Record<TabKey, ElementType> = {
  directory: UsersRound, idcards: IdCard, roles: ShieldCheck, departments: Building2, access: KeyRound, assignments: Layers, approvals: ClipboardCheck, activity: BarChart3, settings: Settings,
  ...EXTRA_TAB_ICONS,
};
const ALL_NAV_TABS = STAFF_TABS.filter(item => item.key !== 'settings');
/** Section-card badges: GET /operations/staff-badges. */
type Badges = {announcements: number; customers: number; reviews: number; alerts: number; coaching: number};
/** In the staff workspace these sections show the signed-in person's own record only. */
const STAFF_VIEW_LABEL: Partial<Record<TabKey, [string, string]>> = {
  idcards: ['My ID Card', 'View and print your card'],
  roles: ['My Role & Permissions', 'Your role and department access'],
  access: ['My Account Access', 'Your MFA, sessions and devices'],
  assignments: ['My Assignments', 'Your tickets, solved and overdue'],
  customers: ['My Customers', 'Notes, requests and lookups'],
  availability: ['My Availability', 'Your status; who is online'],
  coaching: ['My Coaching', 'Goals, feedback and ratings'],
  reviews: ['My Access Review', 'When your access is re-checked'],
  lifecycle: ['My Onboarding', 'Your onboarding checklist'],
};

type Load =
  | {state: 'loading'}
  | {state: 'ready'; directory: DirectoryResponse; events: AuditEvent[]; activityAvailable: boolean; cards: IdCardData[]; settings: SettingsResponse | null; at: number}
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

function tabFromUrl(): TabKey | null {
  const wanted = new URLSearchParams(window.location.search).get('tab');
  if (!wanted) return null;
  if (STAFF_TABS.some(item => item.key === wanted)) return wanted as TabKey;
  return TAB_ALIASES[wanted] ?? null;
}

export default function StaffManagementCenter(): React.JSX.Element {
  const [role, setRole] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({state: 'loading'});
  const [tab, setTab] = useState<TabKey>('directory');
  const [reloadKey, setReloadKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selfEmail, setSelfEmail] = useState('');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const staffView = useStaffView();

  useEffect(() => { const me = getCurrentUser(); setRole(me.role); setSelfEmail(me.email); }, []);
  // Deep links (e.g. a scanned ID-card QR code: ?tab=idcards&verify=…) open the requested section.
  useEffect(() => { const wanted = tabFromUrl(); if (wanted) setTab(wanted); }, []);
  const allowed = role !== null && canManageStaff(role);
  const denied = role !== null && !canManageStaff(role);
  const upperRole = String(role ?? '').toUpperCase();
  const isAdmin = upperRole === 'ADMIN' || upperRole === 'SUPER_ADMIN';
  const rosterOnly = !['ADMIN', 'SUPER_ADMIN', 'DATABASE_ADMIN'].includes(upperRole);
  const badges = useResource<Badges>(allowed ? 'staff-badges' : null, reloadKey).data;

  useEffect(() => {
    if (!allowed) return undefined; // a non-staff account never triggers a request
    const controller = new AbortController();
    // Refetch keeps the frame: a refresh leaves the current figures up (dimmed) until the new ones arrive.
    setLoad(previous => (previous.state === 'ready' ? previous : {state: 'loading'}));
    setRefreshing(true);
    void (async () => {
      try {
        const optional = (path: string) => fetchJson(path, controller.signal).catch(() => null);
        const [directory, audit, cards, settings] = await Promise.all([
          // The full directory is administrator-only; staff read the staff-only roster (no customers, no invitations).
          fetchJson(rosterOnly ? 'staff-roster' : 'directory', controller.signal),
          optional('audit-logs?days=30&size=200'), // the activity feed is optional
          // Staff IDs in the directory: administrators see every card; in the staff workspace only the person's own.
          staffView ? optional('my-staff-card') : optional('staff-center/id-cards'),
          optional('staff-center/settings'),
        ]);
        if (controller.signal.aborted) return;
        const shaped = directory as Partial<DirectoryResponse>;
        if (!Array.isArray(shaped?.users)) throw new Error('The staff directory returned an unexpected response.');
        const events = (audit as {events?: AuditEvent[]} | null)?.events;
        const own = (cards as {card?: IdCardData | null} | null)?.card;
        const cardList = staffView ? (own ? [own] : []) : (cards as {cards?: IdCardData[]} | null)?.cards;
        setLoad({
          state: 'ready',
          directory: {users: shaped.users, teams: Array.isArray(shaped.teams) ? shaped.teams : [], invites: Array.isArray(shaped.invites) ? shaped.invites : []},
          events: Array.isArray(events) ? events : [],
          activityAvailable: Array.isArray(events),
          cards: Array.isArray(cardList) ? cardList : [],
          settings: (settings as SettingsResponse | null)?.settings ? (settings as SettingsResponse) : null,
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
  }, [allowed, reloadKey, rosterOnly, staffView]);

  const ready = load.state === 'ready' ? load : null;
  const loading = load.state === 'loading';
  const now = ready?.at ?? 0;
  const refresh = useCallback(() => setReloadKey(value => value + 1), []);
  const staff = useMemo(() => (ready ? staffOf(ready.directory.users) : []), [ready]);
  const summary = useMemo(() => summarizeStaff(ready?.directory.users ?? [], ready?.directory.invites ?? [], now), [ready, now]);
  const stats = useMemo(() => buildStats(summary, {
    departments: ready?.directory.teams.length ?? 0,
    unassigned: staff.filter(user => !user.teamId).length,
    mfaEnforced: ready?.settings?.settings.requireStaffMfa ?? false,
  }), [summary, ready, staff]);
  const charts = useMemo(() => (ready ? statCharts(ready.directory.users, ready.directory.invites, ready.directory.teams, now) : null), [ready, now]);
  const waiting = useMemo(() => (ready ? ready.directory.invites.filter(invite => isPendingInvite(invite, now)).length + staff.filter(user => user.suspended).length : 0), [ready, staff, now]);
  const adminGate = ready?.settings?.policy.adminChangesNeedSuperAdmin ?? true;
  // Activity alerts are for administrators; the staff view never shows that card to Support Staff.
  const NAV_TABS = useMemo(() => ALL_NAV_TABS.filter(item => item.key !== 'alerts' || isAdmin), [isAdmin]);
  const badgeFor = (key: TabKey): number => {
    if (key === 'approvals') return waiting;
    if (!badges) return 0;
    if (key === 'announcements') return badges.announcements;
    if (key === 'customers') return badges.customers;
    if (key === 'coaching') return badges.coaching;
    if (key === 'reviews') return staffView ? 0 : badges.reviews;
    if (key === 'alerts') return badges.alerts;
    return 0;
  };
  const tabContext: TabContext = useMemo(() => ({
    directory: ready?.directory ?? null, loading, role: upperRole, selfEmail, readOnly: staffView, now, onChanged: refresh,
  }), [ready, loading, upperRole, selfEmail, staffView, now, refresh]);

  // Live: refresh every minute while the tab is visible, and on return to the tab after a minute away.
  const loadedAt = ready?.at ?? null;
  useEffect(() => {
    if (!allowed) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible' && loadedAt !== null && Date.now() - loadedAt > 60_000) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [allowed, refresh, loadedAt]);

  const open = useCallback((next: TabKey) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    url.searchParams.delete('verify');
    window.history.replaceState(null, '', url);
  }, []);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = NAV_TABS.length - 1;
    const columns = window.matchMedia('(min-width: 1280px)').matches ? 8 : window.matchMedia('(min-width: 768px)').matches ? 4 : 2;
    let next = index;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'ArrowDown') next = Math.min(last, index + columns);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - columns);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    open(NAV_TABS[next].key);
    tabRefs.current[next]?.focus();
  };

  const shell = (children: React.ReactNode) => (
    <AppShell
      backgroundClassName="bg-[#031426] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-2.5 p-3 xl:h-screen xl:max-w-none xl:gap-2 xl:overflow-hidden xl:px-4 xl:py-2.5">
      {children}
    </AppShell>
  );

  if (denied || load.state === 'forbidden') {
    return shell(
      <section role="alert" className={`${panel} mx-auto mt-10 max-w-lg px-6 py-10 text-center`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-500/15 text-rose-300"><Lock aria-hidden="true" className="h-6 w-6" /></span>
        <h1 className="mt-3 text-xl font-bold">Staff User Management is restricted</h1>
        <p className="mt-1.5 text-sm text-slate-300">Only staff with directory access and administrators can view staff accounts. If you need access, ask a Super Admin.</p>
        <Link href="/dashboard" className="mt-4 inline-flex rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">Back to Dashboard</Link>
      </section>,
    );
  }

  const updatedAt = ready ? formatWhen(new Date(ready.at).toISOString()).replace('Today, ', '') : null;
  const activeTab = STAFF_TABS.find(item => item.key === tab) ?? STAFF_TABS[0];

  return shell(
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-3 xl:flex-1">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-500/20 text-violet-300 ring-1 ring-violet-400/30">
            <UsersRound aria-hidden="true" className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">Staff User Management</h1>
              <span role="status" className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${loading ? 'border-slate-500/40 bg-slate-500/10 text-slate-300' : load.state === 'error' ? 'border-rose-400/40 bg-rose-400/10 text-rose-300' : 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'}`}>
                {loading ? 'Loading…' : load.state === 'error' ? 'Unavailable' : `Live · ${updatedAt}`}
              </span>
            </div>
            <p className="text-xs text-slate-400 xl:truncate">Manage staff identities, account status, roles, permissions, and organizational assignments.</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link href={staffView ? '/staff/knowledge' : '/support'} className={ghostButton}><CircleHelp aria-hidden="true" className="h-4 w-4" /> Help</Link>
          {staffView ? (
            isAdmin ? <Link href={ADMIN_HREF} className={ghostButton}><ArrowUpRight aria-hidden="true" className="h-4 w-4" /> Admin page</Link> : null
          ) : (
            <Link href="/admin/audit" className={ghostButton}><ScrollText aria-hidden="true" className="h-4 w-4" /> Audit Logs</Link>
          )}
          <button type="button" onClick={() => open('settings')} aria-pressed={tab === 'settings'} className={`${ghostButton} ${tab === 'settings' ? 'border-violet-500! bg-violet-600/30!' : ''}`}><Settings aria-hidden="true" className="h-4 w-4" /> Settings</button>
          <button type="button" onClick={refresh} disabled={loading || refreshing} aria-label="Refresh staff data" title="Refreshes automatically every minute" className={`${ghostButton} px-2.5 disabled:opacity-50`}>
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {staffView ? (
        <div role="note" className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          <Info aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            {isAdmin
              ? 'This is the read-only staff view. Invite staff, change roles, departments and access, and issue ID cards on the admin page.'
              : 'You are viewing staff records. Accounts, roles, departments, access and ID cards are managed by administrators on the admin Staff User Management page; ask an administrator for any change. Your own ID card, role and account access are under the My sections.'}
          </span>
          {isAdmin ? <Link href={`${ADMIN_HREF}?tab=${tab}`} className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 font-semibold text-white hover:bg-sky-500">Open admin page <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" /></Link> : null}
        </div>
      ) : null}

      {allowed ? <AnnouncementBanner reloadKey={reloadKey} onOpen={open} /> : null}

      {load.state === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          <span className="flex items-center gap-2"><TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" /> {load.message}</span>
          <button type="button" onClick={refresh} className="rounded-md border border-rose-300/40 px-2.5 py-1 text-xs! font-semibold! hover:bg-white/10">Try again</button>
        </div>
      ) : null}

      <section aria-label="Staff summary" aria-busy={loading} className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {stats.map((stat: StaffStat) => {
          const Icon = STAT_ICON[stat.key] ?? UsersRound; // never render an undefined component
          const unknown = !ready;
          const target = STAT_TAB[stat.key];
          return (
            <div key={stat.key} className={`${panel} flex flex-col bg-gradient-to-br from-[#0a2140] to-[#07192d] px-3 py-2 motion-safe:transition-opacity ${refreshing && ready ? 'opacity-80' : ''}`}>
              <div className="flex items-center gap-3">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ring-1 ${TONE[unknown ? 'blue' : stat.tone].bubble}`}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                <div className="min-w-0">
                  <p className="text-2xl font-bold leading-none">{unknown ? '—' : stat.value}</p>
                  {target ? (
                    <button type="button" onClick={() => open(target)} className={`mt-0.5 block truncate text-left text-xs! text-slate-200 hover:text-violet-200 ${stat.key === 'roles' ? 'underline decoration-violet-400 underline-offset-2' : ''}`}>{stat.label}</button>
                  ) : <p className="mt-0.5 truncate text-xs text-slate-200">{stat.label}</p>}
                  <span className={`mt-1 inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-semibold ${unknown ? 'border-slate-500/40 bg-slate-500/10 text-slate-300' : TONE[stat.tone].pill}`}>
                    {unknown ? (loading ? 'Loading' : 'Unavailable') : stat.badge}
                  </span>
                </div>
              </div>
              {charts ? <StatTileChart chart={charts[stat.key]} label={stat.label} /> : <span aria-hidden="true" className={`mt-auto block h-px w-full ${loading ? 'animate-pulse bg-slate-600' : 'bg-slate-700/60'}`} />}
            </div>
          );
        })}
      </section>

      <div role="tablist" aria-label="Staff User Management sections" className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8 xl:gap-1.5">
        {NAV_TABS.map((item, index) => {
          const Icon = TAB_ICON[item.key] ?? UsersRound;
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
              tabIndex={selected || (tab === 'settings' && index === 0) ? 0 : -1}
              onClick={() => open(item.key)}
              onKeyDown={event => onTabKeyDown(event, index)}
              className={`flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors xl:gap-2 xl:px-2 xl:py-1.5 ${
                selected ? 'border-violet-500 bg-violet-600/25 shadow-[0_0_0_1px_rgba(139,92,246,.5),0_8px_24px_rgba(124,58,237,.25)]' : 'border-[#1b3b59] bg-[#07192d] hover:border-violet-400/50 hover:bg-white/[.04]'
              }`}>
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full xl:h-8 xl:w-8 ${selected ? 'bg-violet-500/30 text-violet-100' : 'bg-[#0d2a4a] text-sky-200'}`}><Icon aria-hidden="true" className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-bold text-white xl:text-[13px]">
                  <span className="truncate">{staffView ? STAFF_VIEW_LABEL[item.key]?.[0] ?? item.label : item.label}</span>
                  {badgeFor(item.key) > 0 ? <span className={`shrink-0 rounded-full px-1.5 text-[10px] font-bold ${item.key === 'alerts' ? 'bg-rose-500 text-white' : 'bg-amber-500 text-[#1f1300]'}`}>{badgeFor(item.key)}</span> : null}
                </span>
                <span className="block truncate text-xs text-slate-400">{staffView ? STAFF_VIEW_LABEL[item.key]?.[1] ?? item.description : item.description}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div id={`${baseId}-panel`} role="tabpanel" aria-label={activeTab.label} className="flex min-h-0 flex-1 flex-col xl:overflow-y-auto">
        {tab === 'directory' ? (
          <StaffDirectoryPanel ctx={tabContext} cards={ready?.cards ?? []} adminGate={adminGate} onOpen={open} />
        ) : tab === 'idcards' ? (
          <IdCardsTab ctx={tabContext} />
        ) : tab === 'roles' ? (
          <RolesTab ctx={tabContext} />
        ) : tab === 'departments' ? (
          <AssignmentsTab ctx={tabContext} />
        ) : tab === 'access' ? (
          <AccessTab ctx={tabContext} />
        ) : tab === 'assignments' ? (
          staffView ? <MyAssignments /> : <PerformanceTab ctx={tabContext} />
        ) : tab === 'approvals' ? (
          <ApprovalsTab ctx={tabContext} settings={ready?.settings ?? null} onOpen={open} />
        ) : tab === 'activity' ? (
          <ActivityTab ctx={tabContext} events={ready?.events ?? []} available={ready?.activityAvailable ?? true} />
        ) : tab === 'customers' ? (
          <CustomersTab ctx={tabContext} />
        ) : tab === 'availability' ? (
          <AvailabilityTab ctx={tabContext} onOpen={open} />
        ) : tab === 'coaching' ? (
          <CoachingTab ctx={tabContext} />
        ) : tab === 'reviews' ? (
          <ReviewsTab ctx={tabContext} />
        ) : tab === 'lifecycle' ? (
          <LifecycleTab ctx={tabContext} onOpen={open} />
        ) : tab === 'announcements' ? (
          <AnnouncementsTab ctx={tabContext} />
        ) : tab === 'alerts' ? (
          <AlertsTab ctx={tabContext} onOpen={open} />
        ) : (
          <SettingsTab ctx={tabContext} />
        )}
      </div>
    </>,
  );
}

'use client';

import Link from 'next/link';
import {useCallback, useEffect, useId, useMemo, useState} from 'react';
import type {ElementType} from 'react';
import {
  Activity, Bell, CalendarDays, ChartColumn, ChevronDown, Cloud, Contact, Crown, Database, FileText, KeyRound, Layers, LayoutGrid, Lock, MapPin, Network, RefreshCw, Scale,
  ScrollText, Server, Settings, ShieldCheck, TriangleAlert, UserCog, UserRound, Users, UsersRound, Workflow,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {useWorkspace} from '@/components/workspace-context';
import {getCurrentUser} from '@/lib/current-user';
import AccessMonitoring from './AccessMonitoring';
import {KpiMeter, KpiSpark, PosturePanel, SeverityPanel, TrendPanel} from './AdminCharts';
import {formatWhen} from '../staff-management/staff-data';
import {
  ADMIN_SECTIONS, DEFAULT_RANGE, LOADING_SOURCES, QUICK_ACTIONS, RANGE_OPTIONS, accessSummary, buildKpis, canViewAdminCenter, dataOf, healthTiles, isAdminOverview,
  isDevicesOverview, isDirectory, isMdmHealth, isSecurityOverview, isSettingsOverview, isUserMap, isUserTrend, isWorkspaceOverview, kpiCharts, formatBytes, overallHealth, postureChecks, postureScore, recentSecurityEvents, severityTotals,
} from './admin-data';
import type {EventTone, HealthState, Kpi, KpiKey, Severity, Sources, SourceKey, Tone} from './admin-data';

const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]';
const ghostButton = 'inline-flex items-center gap-1.5 rounded-lg border border-[#1b3b59] bg-[#07192d] px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-white/10';

// Full class strings (not built from the tone name) so Tailwind can see them.
const TONE: Record<Tone, {bubble: string; pill: string}> = {
  green: {bubble: 'bg-emerald-500/15 text-emerald-300', pill: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'},
  violet: {bubble: 'bg-violet-500/15 text-violet-300', pill: 'border-violet-400/40 bg-violet-500/10 text-violet-200'},
  amber: {bubble: 'bg-amber-500/15 text-amber-300', pill: 'border-amber-400/40 bg-amber-500/10 text-amber-300'},
  red: {bubble: 'bg-rose-500/15 text-rose-300', pill: 'border-rose-400/40 bg-rose-500/10 text-rose-300'},
  blue: {bubble: 'bg-sky-500/15 text-sky-300', pill: 'border-sky-400/40 bg-sky-500/10 text-sky-300'},
  teal: {bubble: 'bg-teal-500/15 text-teal-300', pill: 'border-teal-400/40 bg-teal-500/10 text-teal-300'},
};
const EVENT_PILL: Record<EventTone, string> = {red: TONE.red.pill, amber: TONE.amber.pill, green: TONE.green.pill, blue: TONE.blue.pill};
const HEALTH_DOT: Record<HealthState, string> = {ok: 'bg-emerald-400', warn: 'bg-amber-400', down: 'bg-rose-400', unknown: 'bg-slate-500'};
const HEALTH_TEXT: Record<HealthState, string> = {ok: 'text-emerald-300', warn: 'text-amber-300', down: 'text-rose-300', unknown: 'text-slate-400'};

const KPI_COLOR: Record<KpiKey, string> = {users: '#38bdf8', staff: '#34d399', devices: '#2dd4bf', alerts: '#fb7185', storage: '#a78bfa'};
const KPI_ICON: Record<KpiKey, ElementType> = {users: Users, staff: UsersRound, devices: Layers, alerts: TriangleAlert, storage: Database};
const SECTION_ICON: Record<string, ElementType> = {overview: LayoutGrid, users: UserRound, staff: Network, automation: Workflow, security: ShieldCheck, compliance: Scale, operations: Activity, reports: ChartColumn, system: Server, settings: Settings};
const ACTION_ICON: Record<string, ElementType> = {users: Users, staff: Contact, roles: UserCog, alerts: TriangleAlert, ip: MapPin, reports: ChartColumn, settings: Settings, audit: ScrollText};
const HEALTH_ICON: Record<string, ElementType> = {api: Server, database: Database, storage: Cloud, mdm: Layers};
// Where each System Health row leads. The Database console (/admin/database) is limited to SUPER_ADMIN and DATABASE_ADMIN by
// middleware.ts; an ADMIN sent there is bounced to the user dashboard, so for them the row opens the same database reading
// (health and response time) in Settings → System Status, which they can open.
const DATABASE_CONSOLE_ROLES = ['SUPER_ADMIN', 'DATABASE_ADMIN'];
function healthHref(key: string, role: string | undefined): string {
  if (key === 'database') return DATABASE_CONSOLE_ROLES.includes(String(role ?? '').toUpperCase()) ? '/admin/database' : '/admin/settings#system-status';
  if (key === 'api') return '/admin/settings#system-status';
  if (key === 'storage') return '/admin/storage';
  return '/admin/devices';
}
const EVENT_ICON: Record<'signin' | 'file' | 'other', ElementType> = {signin: KeyRound, file: FileText, other: ShieldCheck};
const ROLE_LABEL: Record<string, string> = {SUPER_ADMIN: 'Super Administrator', ADMIN: 'Administrator'};

type Me = {name: string; role: string};
const SOURCE_URLS: Record<SourceKey, (days: number) => string> = {
  overview: () => '/api/admin/overview',
  directory: () => '/api/operations/directory',
  security: days => `/api/operations/security-overview?days=${days}`,
  devices: days => `/api/operations/devices-overview?days=${days}`,
  settings: () => '/api/operations/settings-overview',
  mdm: () => '/api/mdm/health',
  workspace: () => '/api/admin/workspace/overview',
  usermap: () => '/api/operations/global-user-map/countries?metric=users',
  usertrend: days => {
    const to = new Date();
    const from = new Date(to.getTime() - (days - 1) * 86_400_000);
    return `/api/operations/global-user-map/trends?metric=users&granularity=day&from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`;
  },
};
const SOURCE_GUARD: Record<SourceKey, (value: unknown) => boolean> = {
  overview: isAdminOverview, directory: isDirectory, security: isSecurityOverview, devices: isDevicesOverview, settings: isSettingsOverview, mdm: isMdmHealth, workspace: isWorkspaceOverview, usermap: isUserMap, usertrend: isUserTrend,
};

async function fetchSource(key: SourceKey, days: number, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(SOURCE_URLS[key](days), {cache: 'no-store', signal});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fadmin-center');
    throw Object.assign(new Error('Sign in to continue.'), {status: 401});
  }
  const body = (await response.json().catch(() => ({error: 'The server returned an invalid response.'}))) as {error?: string};
  // The MDM service answers 503 {ok: false} when it is up but its database check fails: that is a health reading
  // (the tile shows "Unhealthy"), not a failed request.
  if (key === 'mdm' && response.status === 503 && isMdmHealth(body)) return body;
  if (!response.ok) throw Object.assign(new Error(body?.error || `The request failed (${response.status}).`), {status: response.status});
  if (!SOURCE_GUARD[key](body)) throw new Error('The server returned an unexpected response.');
  return body;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? 'A') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export default function AdminCenter(): React.JSX.Element {
  // Hook order matters to the render checks that drive this component: me, days, reloadKey, sources.
  const [me, setMe] = useState<Me | null>(null);
  const [days, setDays] = useState<number>(DEFAULT_RANGE);
  const [reloadKey, setReloadKey] = useState(0);
  const [sources, setSources] = useState<Sources>(LOADING_SOURCES);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const baseId = useId();
  // A severity picked in the Event Distribution chart scopes the Risk Trend and Recent Security Events to that severity.
  const [severityFilter, setSeverityFilter] = useState<Severity | null>(null);
  const [activityTab, setActivityTab] = useState<'events' | 'health'>('events');
  // Picking a severity is a question about events, so bring the events tab forward.
  useEffect(() => { if (severityFilter) setActivityTab('events'); }, [severityFilter]);
  // Inside the admin workspace the frame already has its own top bar with the alerts bell and the signed-in administrator, so this page
  // leaves those two out there instead of drawing them twice.
  const inAdminWorkspace = useWorkspace().kind === 'admin';

  useEffect(() => {
    const user = getCurrentUser();
    setMe({name: user.fullName || 'Administrator', role: String(user.role || '').toUpperCase()});
  }, []);
  const allowed = me !== null && canViewAdminCenter(me.role);
  const denied = me !== null && !allowed;

  useEffect(() => {
    if (!allowed) return undefined; // a non-administrator never triggers a request
    const controller = new AbortController();
    // Refetch keeps the frame: the previous figures stay up (dimmed) until the new ones land, so a refresh never flashes.
    setRefreshing(true);
    const keys = Object.keys(SOURCE_URLS) as SourceKey[];
    let remaining = keys.length;
    for (const key of keys) {
      fetchSource(key, days, controller.signal)
        .then(data => { if (!controller.signal.aborted) setSources(previous => ({...previous, [key]: {state: 'ready', data}})); })
        .catch(error => {
          if (controller.signal.aborted) return;
          setSources(previous => ({...previous, [key]: {state: 'error', message: error instanceof Error ? error.message : 'Unavailable.', status: (error as {status?: number}).status}}));
        })
        .finally(() => { remaining -= 1; if (remaining === 0 && !controller.signal.aborted) { setUpdatedAt(Date.now()); setRefreshing(false); } });
    }
    return () => controller.abort(); // a changed range or a refresh cancels what is still in flight
  }, [allowed, days, reloadKey]);

  const forbidden = sources.overview.state === 'error' && sources.overview.status === 403;
  const loading = Object.values(sources).some(source => source.state === 'loading');
  const failed = (Object.keys(sources) as SourceKey[]).filter(key => sources[key].state === 'error');
  const security = dataOf(sources.security);
  const devices = dataOf(sources.devices);
  const workspace = dataOf(sources.workspace);
  const userMap = dataOf(sources.usermap);

  const kpis = useMemo(() => buildKpis(sources, days), [sources, days]);
  const checks = useMemo(() => postureChecks(sources), [sources]);
  const score = useMemo(() => postureScore(checks), [checks]);
  const severity = useMemo(() => severityTotals(security?.series), [security]);
  const events = useMemo(
    () => recentSecurityEvents(severityFilter ? security?.alerts.filter(alert => String(alert.severity).toLowerCase() === severityFilter) : security?.alerts),
    [security, severityFilter],
  );
  const filterLabel = severityFilter ? severity.items.find(item => item.key === severityFilter)?.label ?? severityFilter : null;
  const tiles = useMemo(() => healthTiles(sources), [sources]);
  const overall = useMemo(() => overallHealth(tiles), [tiles]);
  const access = useMemo(() => accessSummary(devices), [devices]);
  const refresh = useCallback(() => setReloadKey(value => value + 1), []);
  // Live: refresh every minute while the tab is visible, and as soon as it becomes visible again.
  useEffect(() => {
    if (!allowed) return undefined;
    const tick = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = window.setInterval(tick, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible' && updatedAt !== null && Date.now() - updatedAt > 60_000) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [allowed, refresh, updatedAt]);
  const charts = useMemo(() => kpiCharts(sources, days), [sources, days]);

  const shell = (children: React.ReactNode) => (
    <AppShell
      backgroundClassName="bg-[#031426] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-2.5 p-3 xl:h-screen xl:max-w-none xl:gap-1.5 xl:overflow-hidden xl:px-4 xl:py-2">
      {children}
    </AppShell>
  );

  if (denied || forbidden) {
    return shell(
      <section role="alert" className={`${panel} mx-auto mt-10 max-w-lg px-6 py-10 text-center`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-500/15 text-rose-300">
          <Lock aria-hidden="true" className="h-6 w-6" />
        </span>
        <h1 className="mt-3 text-xl font-bold">Admin Center is restricted</h1>
        <p className="mt-1.5 text-sm text-slate-300">Only administrators can open the Admin Center. If you need access, ask a Super Admin.</p>
        <Link href="/dashboard" className="mt-4 inline-flex rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">Back to Dashboard</Link>
      </section>,
    );
  }

  const openAlerts = security?.kpis.openAlerts ?? 0;

  return shell(
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-3 xl:flex-1">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
            <Crown aria-hidden="true" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight">Admin Center</h1>
              <span className="rounded-full border border-violet-400/40 bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200">System Administration</span>
              <span role="status" className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${loading ? 'border-slate-500/40 bg-slate-500/10 text-slate-300' : failed.length === Object.keys(SOURCE_URLS).length ? 'border-rose-400/40 bg-rose-400/10 text-rose-300' : 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'}`}>
                {loading ? 'Loading…' : failed.length === Object.keys(SOURCE_URLS).length ? 'Unavailable' : `Live data${updatedAt ? ` · updated ${formatWhen(new Date(updatedAt).toISOString()).replace('Today, ', '')}` : ''}`}
              </span>
            </div>
            <p className="text-xs text-slate-400 xl:truncate">Full control, security, and operational management for iSaveCloud.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className="relative inline-flex items-center">
            <span className="sr-only">Date range</span>
            <CalendarDays aria-hidden="true" className="pointer-events-none absolute left-2.5 h-4 w-4 text-slate-300" />
            <select value={days} onChange={event => setDays(Number(event.target.value))} className="appearance-none rounded-lg border border-[#1b3b59] bg-slate-900 py-1.5 pl-8 pr-8 text-sm text-slate-100">
              {RANGE_OPTIONS.map(option => <option key={option.days} value={option.days}>{option.label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 h-4 w-4 text-slate-300" />
          </label>
          <button type="button" onClick={refresh} disabled={loading || refreshing} aria-label="Refresh admin data" title="Refreshes automatically every minute" className={`${ghostButton} px-2.5 disabled:opacity-50`}>
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
          {inAdminWorkspace ? null : (
            <>
              <Link href="/admin/security" aria-label={`Security alerts: ${openAlerts} open`} title="Security alerts" className={`${ghostButton} relative px-2.5`}>
                <Bell aria-hidden="true" className="h-4 w-4" />
                {openAlerts > 0 ? <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#031426]" /> : null}
              </Link>
              <div className="flex items-center gap-2 rounded-lg border border-[#1b3b59] bg-[#07192d] py-1 pl-1.5 pr-3">
                <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-violet-600 text-xs font-bold">{initials(me?.name ?? 'Administrator')}</span>
                <span className="leading-tight">
                  <span className="block text-sm font-semibold">{me?.name ?? 'Administrator'}</span>
                  <span className="block text-[10px] text-slate-400">{ROLE_LABEL[me?.role ?? ''] ?? 'Administrator'}</span>
                </span>
              </div>
            </>
          )}
        </div>
      </header>

      {failed.length > 0 && failed.length < Object.keys(SOURCE_URLS).length && !loading ? (
        <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-100">
          Some data could not be loaded ({failed.map(key => key === 'mdm' ? 'device management' : key === 'usermap' ? 'user map' : key === 'usertrend' ? 'user trend' : key).join(', ')}). The panels that depend on it say so.
          <button type="button" onClick={refresh} className="ml-2 rounded-md border border-amber-300/40 px-2 py-0.5 text-[11px]! font-semibold! hover:bg-white/10">Try again</button>
        </div>
      ) : null}
      {failed.length === Object.keys(SOURCE_URLS).length && !loading ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
          <span className="flex items-center gap-2"><TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" /> The admin data could not be loaded. Check your connection and try again.</span>
          <button type="button" onClick={refresh} className="rounded-md border border-rose-300/40 px-2.5 py-1 text-xs! font-semibold! hover:bg-white/10">Try again</button>
        </div>
      ) : null}

      <section aria-label="Platform summary" aria-busy={loading} className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
        {kpis.map((kpi: Kpi) => {
          const Icon = KPI_ICON[kpi.key];
          const chart = charts[kpi.key];
          return (
            <div key={kpi.key} className={`${panel} flex items-center gap-2.5 px-2.5 py-1.5 motion-safe:transition-opacity ${refreshing && !loading ? 'opacity-80' : ''}`}>
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${TONE[kpi.tone].bubble}`}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-xl font-bold leading-none">{kpi.value}</p>
                <p className="mt-0.5 truncate text-[11px] text-slate-300">{kpi.label}</p>
                {kpi.badge ? (
                  <span title={kpi.hint} className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold ${TONE[kpi.tone].pill}`}>
                    {kpi.direction === 'up' ? <span aria-hidden="true">↑</span> : kpi.direction === 'down' ? <span aria-hidden="true">↓</span> : null}
                    {kpi.badge}
                  </span>
                ) : (
                  <span className="mt-0.5 inline-flex rounded-full border border-slate-500/40 bg-slate-500/10 px-1.5 py-px text-[10px] font-semibold text-slate-300">{loading ? 'Loading' : 'Unavailable'}</span>
                )}
              </div>
              {/* Live chart: each tile keeps one colour, whatever its badge says, so the reader learns it. */}
              <div className="ml-auto flex min-w-0 max-w-[60%] flex-1 items-center self-stretch pl-1">
                {chart?.kind === 'meter' ? (
                  <KpiMeter segments={chart.segments} onLabel={chart.onLabel} offLabel={chart.offLabel} caption={chart.caption} />
                ) : chart ? (
                  <KpiSpark points={chart.points} kind={chart.kind} color={KPI_COLOR[kpi.key]} caption={chart.caption} format={chart.unit === 'bytes' ? value => formatBytes(value) : value => value.toLocaleString('en-US')} />
                ) : (
                  <span aria-hidden="true" className={`h-px w-full ${loading ? 'animate-pulse bg-slate-600' : 'bg-slate-700/60'}`} />
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section aria-label="Administrative workflow summary" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {[
          ['Staff', workspace?.staff.total],
          ['Active workflows', workspace?.workflows.enabled],
          ['Runs · 30 days', workspace?.executions.total],
          ['Failed runs', workspace?.executions.failed],
          ['Pending approvals', workspace?.pendingApprovals],
          ['Events · 24 hours', workspace?.eventsLast24Hours],
        ].map(([label, value]) => (
          <Link key={String(label)} href={label === 'Staff' ? '/admin/staff' : label === 'Pending approvals' ? '/admin/automation' : '/admin/analytics'} className={`${panel} px-3 py-2 hover:border-violet-400/50`}>
            <span className="block text-xl font-bold">{typeof value === 'number' ? value.toLocaleString('en-US') : loading ? '…' : '—'}</span>
            <span className="block truncate text-[11px] text-slate-300">{label}</span>
          </Link>
        ))}
      </section>

      <nav aria-label="Admin sections" className="flex gap-1.5 overflow-x-auto pb-0.5">
        {ADMIN_SECTIONS.map(section => {
          const Icon = SECTION_ICON[section.key];
          const current = section.key === 'overview';
          return (
            <Link
              key={section.key}
              href={section.href}
              aria-current={current ? 'page' : undefined}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1 text-[13px] font-medium ${current ? 'border-violet-500 bg-violet-600 text-white' : 'border-[#1b3b59] bg-[#07192d] text-slate-300 hover:bg-white/10'}`}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {section.label}
            </Link>
          );
        })}
      </nav>

      <div className="min-h-0 flex-1 xl:overflow-y-auto">
        <div className="grid gap-2 xl:grid-cols-12 xl:content-start xl:gap-1.5">
          <section aria-labelledby={`${baseId}-posture`} className={`${panel} p-2.5 xl:col-span-4`}>
            <h2 id={`${baseId}-posture`} className="text-sm font-bold">Security Posture</h2>
            <PosturePanel checks={checks} score={score} />
          </section>

          <section aria-labelledby={`${baseId}-trend`} className={`${panel} min-w-0 p-2.5 xl:col-span-5`}>
            <TrendPanel
              series={security?.series ?? []}
              filter={severityFilter}
              onClearFilter={() => setSeverityFilter(null)}
              range={days}
              unavailable={security ? null : loading ? 'Loading…' : 'Unavailable'}
              headingId={`${baseId}-trend`}
              badge={security && typeof security.kpis.openAlertsChange === 'number' && Number.isFinite(security.kpis.openAlertsChange) ? (
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${security.kpis.openAlertsChange > 0 ? TONE.red.pill : TONE.green.pill}`}>
                  {security.kpis.openAlertsChange > 0 ? '↑' : '↓'} {Math.abs(Math.round(security.kpis.openAlertsChange))}% alerts
                </span>
              ) : null}
            />
          </section>

          <section aria-labelledby={`${baseId}-dist`} title={severityFilter ? 'Click the selected severity again to clear the filter' : 'Click a severity to filter the trend and events'} className={`${panel} min-w-0 p-2.5 xl:col-span-3`}>
            <h2 id={`${baseId}-dist`} className="truncate text-sm font-bold">Event Distribution <span className="text-[11px] font-normal text-slate-400">({security ? severity.total.toLocaleString('en-US') : '—'})</span></h2>
            <SeverityPanel total={severity.total} items={severity.items} available={Boolean(security)} filter={severityFilter} onFilter={setSeverityFilter} />
          </section>

          {/* Left column: Recent Security Events and System Health share one compact card (tabs), with Quick Actions beneath. */}
          <div className="flex min-w-0 flex-col gap-2.5 xl:col-span-4 xl:gap-1.5 xl:self-start">
            <section aria-label="Security events and system health" className={`${panel} flex flex-col`}>
              <div role="tablist" aria-label="Activity panels" className="flex items-center gap-1 border-b border-[#1b3b59] px-1.5 pt-1.5">
                {([
                  {key: 'events', label: 'Security Events', extra: security ? <span className="rounded-full bg-white/10 px-1.5 text-[10px] font-semibold tabular-nums text-slate-200">{events.length}</span> : null},
                  {key: 'health', label: 'System Health', extra: <span aria-hidden="true" className={`h-2 w-2 rounded-full ${HEALTH_DOT[overall.state]}`} />},
                ] as const).map(tab => {
                  const selected = activityTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      id={`${baseId}-tab-${tab.key}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`${baseId}-panel-${tab.key}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActivityTab(tab.key)}
                      onKeyDown={event => {
                        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                          event.preventDefault();
                          const next = tab.key === 'events' ? 'health' : 'events';
                          setActivityTab(next);
                          document.getElementById(`${baseId}-tab-${next}`)?.focus();
                        }
                      }}
                      className={`-mb-px inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-2.5 py-1.5 text-xs! font-semibold! ${selected ? 'border-violet-400 bg-white/[.04] text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
                      {tab.label}
                      {tab.extra}
                    </button>
                  );
                })}
                <span className="ml-auto pb-1 pr-1.5">
                  {activityTab === 'events' && filterLabel ? (
                    <button type="button" onClick={() => setSeverityFilter(null)} title="Show all severities" className="mr-2 inline-flex items-center gap-1 rounded-full border border-slate-500/40 bg-white/5 px-2 py-px text-[10px]! font-semibold! text-slate-200 hover:bg-white/10">
                      {filterLabel} only <span aria-hidden="true">×</span><span className="sr-only">(clear filter)</span>
                    </button>
                  ) : null}
                  {activityTab === 'events' ? (
                    <Link href="/admin/security" className="text-[11px] font-semibold text-sky-300 hover:text-sky-200">View all</Link>
                  ) : (
                    <span role="status" className={`inline-flex items-center gap-1 text-[11px] font-semibold ${HEALTH_TEXT[overall.state]}`}>{overall.text}</span>
                  )}
                </span>
              </div>

              <div id={`${baseId}-panel-events`} role="tabpanel" aria-labelledby={`${baseId}-tab-events`} hidden={activityTab !== 'events'} className="h-[9.75rem] overflow-y-auto">
                {events.length > 0 ? (
                  <ul className="divide-y divide-white/5 py-0.5">
                    {events.map(event => {
                      const Icon = EVENT_ICON[event.kind];
                      return (
                        <li key={event.id}>
                          <Link href="/admin/security" title={`${event.title} — ${event.detail}. Open in Security Center.`} className="flex items-center gap-2 px-2.5 py-[3px] hover:bg-white/[.04]">
                            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${TONE[event.tone === 'red' ? 'red' : event.tone === 'amber' ? 'amber' : event.tone === 'green' ? 'green' : 'blue'].bubble}`}>
                              <Icon aria-hidden="true" className="h-3 w-3" />
                            </span>
                            <span className="min-w-0 flex-1 leading-tight">
                              <span className="block truncate text-[11px] font-semibold">{event.title}</span>
                              <span className="block truncate text-[10px] text-slate-400">{event.detail}</span>
                            </span>
                            <span className={`inline-flex shrink-0 rounded-full border px-1.5 py-px text-[10px] font-semibold capitalize ${EVENT_PILL[event.tone]}`}>{event.severity}</span>
                            <span className="w-12 shrink-0 text-right text-[9.5px] leading-tight text-slate-400">
                              {formatWhen(event.time).split(', ').map((part, index) => <span key={index} className="block whitespace-nowrap">{part}</span>)}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="grid h-full place-items-center px-4 py-4 text-center text-xs text-slate-400">{!security ? (loading ? 'Loading events…' : 'Security events are unavailable right now.') : (filterLabel ? `No ${filterLabel.toLowerCase()} events in this period.` : 'No security events in this period.')}</p>
                )}
              </div>

              <div id={`${baseId}-panel-health`} role="tabpanel" aria-labelledby={`${baseId}-tab-health`} hidden={activityTab !== 'health'} className="h-[9.75rem] overflow-y-auto">
                <ul className="divide-y divide-white/5 py-0.5">
                  {tiles.map(tile => {
                    const Icon = HEALTH_ICON[tile.key];
                    return (
                      <li key={tile.key}>
                        <Link href={healthHref(tile.key, me?.role)} title={`Open ${tile.label}`} className="flex items-center gap-2 px-2.5 py-[7px] hover:bg-white/[.04]">
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-sky-500/15 text-sky-300"><Icon aria-hidden="true" className="h-3.5 w-3.5" /></span>
                          <span className="min-w-0 flex-1 truncate text-xs font-semibold">{tile.label}</span>
                          <span className={`flex shrink-0 items-center gap-1.5 text-[11px] font-semibold ${HEALTH_TEXT[tile.state]}`}>
                            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${HEALTH_DOT[tile.state]}`} />
                            {tile.status}{tile.detail ? <span className="font-normal text-slate-400">· {tile.detail}</span> : null}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>

            <section aria-labelledby={`${baseId}-quick`} className={`${panel} p-2`}>
              <h2 id={`${baseId}-quick`} className="text-sm font-bold">Admin Quick Actions</h2>
              <ul className="mt-1.5 grid grid-cols-4 gap-1.5 sm:grid-cols-8 xl:grid-cols-4">
                {QUICK_ACTIONS.map(action => {
                  const Icon = ACTION_ICON[action.key];
                  return (
                    <li key={action.key}>
                      <Link href={action.href} className="flex h-full flex-col items-center gap-0.5 rounded-lg border border-[#1b3b59] bg-[#091f36] px-0.5 py-1 text-center text-[10px] font-medium leading-tight text-slate-200 hover:border-violet-400/60 hover:bg-white/5">
                        <span className="grid h-6 w-6 place-items-center rounded-lg bg-violet-500/15 text-violet-300"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                        {action.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <AccessMonitoring access={access} userMap={userMap} userMapState={sources.usermap.state} loading={loading} />
        </div>
      </div>
    </>,
  );
}

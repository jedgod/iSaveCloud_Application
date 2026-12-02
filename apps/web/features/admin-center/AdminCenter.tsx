'use client';

import Link from 'next/link';
import {useCallback, useEffect, useId, useMemo, useState} from 'react';
import type {ElementType} from 'react';
import {
  Activity, Bell, CalendarDays, ChartColumn, Check, ChevronDown, Cloud, Contact, Crown, Database, EllipsisVertical, FileText, KeyRound, Layers, LayoutGrid, Lock, MapPin, Network, RefreshCw, Scale,
  ScrollText, Server, Settings, ShieldCheck, TriangleAlert, UserCog, UserRound, Users, UsersRound, Workflow,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {useWorkspace} from '@/components/workspace-context';
import {getCurrentUser} from '@/lib/current-user';
import WorldMap from './WorldMap';
import {donutArcs, formatWhen} from '../staff-management/staff-data';
import {
  ADMIN_SECTIONS, CHECK_HINTS, DEFAULT_RANGE, LOADING_SOURCES, QUICK_ACTIONS, RANGE_OPTIONS, accessSummary, alertTrend, buildKpis, canViewAdminCenter, chartGeometry, dataOf, formatDay, healthTiles, isAdminOverview,
  isDevicesOverview, isDirectory, isMdmHealth, isSecurityOverview, isSettingsOverview, isWorkspaceOverview, overallHealth, postureChecks, postureScore, recentSecurityEvents, severityTotals,
} from './admin-data';
import type {EventTone, HealthState, Kpi, KpiKey, Sources, SourceKey, Tone} from './admin-data';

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

const KPI_ICON: Record<KpiKey, ElementType> = {users: Users, staff: UsersRound, devices: Layers, alerts: TriangleAlert, storage: Database};
const SECTION_ICON: Record<string, ElementType> = {overview: LayoutGrid, users: UserRound, staff: Network, automation: Workflow, security: ShieldCheck, compliance: Scale, operations: Activity, reports: ChartColumn, system: Server, settings: Settings};
const ACTION_ICON: Record<string, ElementType> = {users: Users, staff: Contact, roles: UserCog, alerts: TriangleAlert, ip: MapPin, reports: ChartColumn, settings: Settings, audit: ScrollText};
const HEALTH_ICON: Record<string, ElementType> = {api: Server, database: Database, storage: Cloud, mdm: Layers};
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
};
const SOURCE_GUARD: Record<SourceKey, (value: unknown) => boolean> = {
  overview: isAdminOverview, directory: isDirectory, security: isSecurityOverview, devices: isDevicesOverview, settings: isSettingsOverview, mdm: isMdmHealth, workspace: isWorkspaceOverview,
};

async function fetchSource(key: SourceKey, days: number, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(SOURCE_URLS[key](days), {cache: 'no-store', signal});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fadmin-center');
    throw Object.assign(new Error('Sign in to continue.'), {status: 401});
  }
  const body = (await response.json().catch(() => ({error: 'The server returned an invalid response.'}))) as {error?: string};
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
  const baseId = useId();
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
    setSources(LOADING_SOURCES);
    const keys = Object.keys(SOURCE_URLS) as SourceKey[];
    let remaining = keys.length;
    for (const key of keys) {
      fetchSource(key, days, controller.signal)
        .then(data => { if (!controller.signal.aborted) setSources(previous => ({...previous, [key]: {state: 'ready', data}})); })
        .catch(error => {
          if (controller.signal.aborted) return;
          setSources(previous => ({...previous, [key]: {state: 'error', message: error instanceof Error ? error.message : 'Unavailable.', status: (error as {status?: number}).status}}));
        })
        .finally(() => { remaining -= 1; if (remaining === 0 && !controller.signal.aborted) setUpdatedAt(Date.now()); });
    }
    return () => controller.abort(); // a changed range or a refresh cancels what is still in flight
  }, [allowed, days, reloadKey]);

  const forbidden = sources.overview.state === 'error' && sources.overview.status === 403;
  const loading = Object.values(sources).some(source => source.state === 'loading');
  const failed = (Object.keys(sources) as SourceKey[]).filter(key => sources[key].state === 'error');
  const security = dataOf(sources.security);
  const devices = dataOf(sources.devices);
  const workspace = dataOf(sources.workspace);

  const kpis = useMemo(() => buildKpis(sources, days), [sources, days]);
  const checks = useMemo(() => postureChecks(sources), [sources]);
  const score = useMemo(() => postureScore(checks), [checks]);
  const trend = useMemo(() => alertTrend(security?.series), [security]);
  const severity = useMemo(() => severityTotals(security?.series), [security]);
  const events = useMemo(() => recentSecurityEvents(security?.alerts), [security]);
  const tiles = useMemo(() => healthTiles(sources), [sources]);
  const overall = useMemo(() => overallHealth(tiles), [tiles]);
  const access = useMemo(() => accessSummary(devices), [devices]);
  const refresh = useCallback(() => setReloadKey(value => value + 1), []);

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
  const trendValues = trend.map(item => item.value);
  const trendSum = trendValues.reduce((sum, value) => sum + value, 0);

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
          <button type="button" onClick={refresh} disabled={loading} aria-label="Refresh admin data" title="Refresh" className={`${ghostButton} px-2.5 disabled:opacity-50`}>
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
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
          Some data could not be loaded ({failed.map(key => key === 'mdm' ? 'device management' : key).join(', ')}). The panels that depend on it say so.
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
          return (
            <div key={kpi.key} className={`${panel} flex items-center gap-2.5 px-2.5 py-1.5`}>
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
            <div className="mt-1 flex items-center gap-3">
              <Gauge percent={score.percent} passing={score.passing} evaluated={score.evaluated} label={score.label} />
              <ul className="min-w-0 flex-1 space-y-0.5 text-xs">
                {checks.map(check => (
                  <li key={check.key} title={CHECK_HINTS[check.key]} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-slate-200">
                      <span aria-hidden="true" className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${check.state === 'pass' ? 'bg-emerald-500 text-white' : check.state === 'fail' ? 'bg-rose-500 text-white' : 'bg-slate-600 text-slate-200'}`}>
                        {check.state === 'pass' ? <Check className="h-3 w-3" strokeWidth={3} /> : check.state === 'fail' ? '!' : '?'}
                      </span>
                      <span className="truncate">{check.label}</span>
                    </span>
                    <span className={`shrink-0 text-xs font-semibold ${check.state === 'pass' ? 'text-emerald-300' : check.state === 'fail' ? 'text-rose-300' : 'text-slate-400'}`}>
                      <span className="sr-only">{check.state === 'pass' ? 'Passing: ' : check.state === 'fail' ? 'Failing: ' : 'Not evaluated: '}</span>
                      {check.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section aria-labelledby={`${baseId}-trend`} className={`${panel} p-2.5 xl:col-span-4`}>
            <div className="flex items-center justify-between gap-2">
              <h2 id={`${baseId}-trend`} className="text-sm font-bold">Risk Trend <span className="ml-1 text-[11px] font-normal text-slate-400">alerts per day</span></h2>
              {security && typeof security.kpis.openAlertsChange === 'number' && Number.isFinite(security.kpis.openAlertsChange) ? (
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${security.kpis.openAlertsChange > 0 ? TONE.red.pill : TONE.green.pill}`}>
                  {security.kpis.openAlertsChange > 0 ? '↑' : '↓'} {Math.abs(Math.round(security.kpis.openAlertsChange))}% alerts
                </span>
              ) : null}
            </div>
            <TrendChart values={trendValues} days={trend.map(item => item.day)} empty={!security ? (loading ? 'Loading…' : 'Unavailable') : trendSum === 0 ? 'No alerts in this period' : null} range={days} />
          </section>

          <section aria-labelledby={`${baseId}-dist`} className={`${panel} p-2.5 xl:col-span-4`}>
            <h2 id={`${baseId}-dist`} className="text-sm font-bold">Event Distribution ({security ? severity.total.toLocaleString('en-US') : '—'}) <span className="ml-1 text-[11px] font-normal text-slate-400">by severity</span></h2>
            <div className="mt-1 flex items-center gap-4">
              <SeverityDonut total={severity.total} items={severity.items} available={Boolean(security)} />
              <ul className="min-w-0 flex-1 space-y-0.5 text-xs">
                {severity.items.map(item => (
                  <li key={item.key} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-200"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{backgroundColor: item.color}} />{item.label}</span>
                    <span className="tabular-nums text-slate-300">{security ? `${item.count.toLocaleString('en-US')} (${item.percent}%)` : '—'}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section aria-labelledby={`${baseId}-events`} className={`${panel} flex flex-col xl:col-span-4`}>
            <div className="flex items-center justify-between px-3 pb-1 pt-3">
              <h2 id={`${baseId}-events`} className="text-sm font-bold">Recent Security Events</h2>
              <Link href="/admin/security" className="text-xs font-semibold text-sky-300 hover:text-sky-200">View All</Link>
            </div>
            {events.length > 0 ? (
              <ul className="flex flex-1 flex-col divide-y divide-white/5">
                {events.map(event => {
                  const Icon = EVENT_ICON[event.kind];
                  return (
                    <li key={event.id} className="flex max-h-12 min-h-10 flex-1 items-center gap-2.5 px-3 py-0.5">
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${TONE[event.tone === 'red' ? 'red' : event.tone === 'amber' ? 'amber' : event.tone === 'green' ? 'green' : 'blue'].bubble}`}>
                        <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold">{event.title}</p>
                        <p title={event.detail} className="truncate text-[11px] text-slate-400">{event.detail}</p>
                      </div>
                      <span className={`inline-flex shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${EVENT_PILL[event.tone]}`}>{event.severity}</span>
                      <span className="hidden w-16 shrink-0 text-right text-[11px] leading-tight text-slate-300 xl:block">
                        {/* "Today, 01:06 AM" / "Dec 1, 10:24 PM": date on the first line, clock on the second, so it never splits mid-time. */}
                        {formatWhen(event.time).split(', ').map((part, index) => <span key={index} className="block whitespace-nowrap">{part}</span>)}
                      </span>
                      <Link href="/admin/security" aria-label={`Open ${event.title} in Security Center`} title="Open in Security Center" className="shrink-0 rounded-md p-0.5 text-slate-400 hover:bg-white/10 hover:text-white">
                        <EllipsisVertical aria-hidden="true" className="h-4 w-4" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="grid flex-1 place-items-center px-4 py-8 text-center text-sm text-slate-400">{!security ? (loading ? 'Loading events…' : 'Security events are unavailable right now.') : 'No security events in this period.'}</p>
            )}
          </section>

          <div className="flex flex-col gap-2.5 xl:col-span-4 xl:gap-2">
            <section aria-labelledby={`${baseId}-health`} className={`${panel} p-2.5`}>
              <div className="flex items-center justify-between gap-2">
                <h2 id={`${baseId}-health`} className="text-sm font-bold">System Health</h2>
                <span role="status" className={`inline-flex items-center gap-1.5 text-xs font-semibold ${HEALTH_TEXT[overall.state]}`}>
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full ${HEALTH_DOT[overall.state]}`} /> {overall.text}
                </span>
              </div>
              <ul className="mt-1.5 grid grid-cols-2 gap-1.5">
                {tiles.map(tile => {
                  const Icon = HEALTH_ICON[tile.key];
                  return (
                    <li key={tile.key} className="flex items-center gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2 py-1.5">
                      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-sky-500/15 text-sky-300"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                      <span className="min-w-0">
                        <span className="block truncate text-[11px] font-semibold">{tile.label}</span>
                        <span className={`flex items-center gap-1.5 text-[11px] ${HEALTH_TEXT[tile.state]}`}>
                          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${HEALTH_DOT[tile.state]}`} />
                          {tile.status}{tile.detail ? ` · ${tile.detail}` : ''}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby={`${baseId}-quick`} className={`${panel} p-2.5`}>
              <h2 id={`${baseId}-quick`} className="text-sm font-bold">Admin Quick Actions</h2>
              <ul className="mt-1.5 grid grid-cols-4 gap-1.5 lg:grid-cols-8">
                {QUICK_ACTIONS.map(action => {
                  const Icon = ACTION_ICON[action.key];
                  return (
                    <li key={action.key}>
                      <Link href={action.href} className="flex h-full flex-col items-center gap-0.5 rounded-lg border border-[#1b3b59] bg-[#091f36] px-0.5 py-1.5 text-center text-[10px] font-medium leading-tight text-slate-200 hover:border-violet-400/60 hover:bg-white/5">
                        <span className="grid h-6 w-6 place-items-center rounded-lg bg-violet-500/15 text-violet-300"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                        {action.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <section aria-labelledby={`${baseId}-access`} className={`${panel} flex flex-col p-2.5 xl:col-span-4`}>
            <div className="flex items-center justify-between">
              <h2 id={`${baseId}-access`} className="text-sm font-bold">Access &amp; IP Monitoring</h2>
              <Link href="/admin/mapping" className="text-xs font-semibold text-sky-300 hover:text-sky-200">View Map</Link>
            </div>
            {access ? (
              <>
                <div className="mt-1 h-24 overflow-hidden rounded-lg border border-[#1b3b59] bg-[#06182b]">
                  <WorldMap label={`World map backdrop. ${access.countries} ${access.countries === 1 ? 'country' : 'countries'} seen; pins are on the Mapping page.`} />
                </div>
                <ul className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                  <AccessRow color="bg-emerald-400" label="Trusted devices" value={access.trusted} />
                  <AccessRow color="bg-rose-400" label="Untrusted devices" value={access.untrusted} />
                  <AccessRow color="bg-amber-400" label="High-risk live sessions" value={access.highRisk} />
                  <AccessRow color="bg-sky-400" label="Countries seen" value={access.countries} />
                </ul>
                <h3 className="mt-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Risky sessions</h3>
                {access.risky.length > 0 ? (
                  <ul className="mt-1 flex-1 divide-y divide-white/5">
                    {access.risky.slice(0, 1).map(session => (
                      <li key={session.id} className="py-1.5 text-xs">
                        <p className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{session.ip || 'Unknown IP'}</span><span className="shrink-0 text-slate-400">{formatWhen(session.lastUsedAt)}</span></p>
                        <p className="truncate text-slate-400" title={`${session.client ?? 'Unknown client'} · ${session.reason ?? ''}`}>{session.client ?? 'Unknown client'} · {session.reason ?? 'Flagged'}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 grid flex-1 place-items-center text-center text-sm text-slate-400">No high-risk sessions are live right now.</p>
                )}
              </>
            ) : (
              <p className="grid flex-1 place-items-center px-4 py-8 text-center text-sm text-slate-400">{loading ? 'Loading access data…' : 'Access data is unavailable right now.'}</p>
            )}
          </section>
        </div>
      </div>
    </>,
  );
}

function AccessRow({color, label, value}: {color: string; label: string; value: number}): React.JSX.Element {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-slate-200"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${color}`} />{label}</span>
      <span className="font-semibold tabular-nums">{value.toLocaleString('en-US')}</span>
    </li>
  );
}

/** A half-circle gauge. pathLength="100" makes the dash length equal the percentage. */
function Gauge({percent, passing, evaluated, label}: {percent: number | null; passing: number; evaluated: number; label: string}): React.JSX.Element {
  const value = percent ?? 0;
  const color = percent === null ? '#64748b' : percent === 100 ? '#22c55e' : percent >= 80 ? '#84cc16' : percent >= 50 ? '#f59e0b' : '#ef4444';
  const arc = 'M14 70 A56 56 0 0 1 126 70';
  const tone: Tone = percent === null ? 'blue' : percent === 100 ? 'green' : percent >= 80 ? 'teal' : 'amber';
  return (
    <div className="flex w-[122px] shrink-0 flex-col items-center">
      <div className="relative h-[70px] w-[118px]">
        <svg viewBox="0 0 140 84" role="img" aria-label={percent === null ? 'Security posture could not be evaluated' : `${passing} of ${evaluated} security checks passing (${percent}%)`} className="h-full w-full">
          <defs>
            {/* Red on the left through amber to green on the right: the filled part shows where the score sits on that scale. */}
            <linearGradient id="admin-gauge-scale" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#ef4444" />
              <stop offset="0.5" stopColor="#f59e0b" />
              <stop offset="1" stopColor="#22c55e" />
            </linearGradient>
          </defs>
          <path d={arc} pathLength={100} fill="none" stroke="#10233b" strokeWidth="12" strokeLinecap="round" />
          {percent !== null && value > 0 ? <path d={arc} pathLength={100} fill="none" stroke="url(#admin-gauge-scale)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${value} 100`} /> : null}
        </svg>
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 text-center">
          <span className="block text-[22px] font-bold leading-none">{percent === null ? '—' : `${percent}%`}</span>
          <span className="block text-[10px] text-slate-300">Checks passing</span>
        </div>
      </div>
      <span className={`mt-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-px text-[10px] font-semibold ${TONE[tone].pill}`}>
        {percent === 100 ? <Check aria-hidden="true" className="h-3 w-3" /> : null}
        {label}{evaluated > 0 ? ` · ${passing}/${evaluated}` : ''}
      </span>
    </div>
  );
}

function TrendChart({values, days, empty, range}: {values: number[]; days: string[]; empty: string | null; range: number}): React.JSX.Element {
  const width = 300;
  const height = 76;
  const geometry = chartGeometry(values, width - 26, height, 3);
  const ticks = [geometry.max, geometry.max / 2, 0];
  const labelAt = (index: number) => (days[index] ? formatDay(days[index]) : '');
  const summary = values.length === 0 ? 'No alert data' : `Alerts per day over the last ${range} days: ${values.join(', ')}`;
  return (
    <div className="relative mt-1">
      <svg viewBox={`0 0 ${width} ${height + 14}`} role="img" aria-label={summary} className="h-[90px] w-full">
        <defs>
          <linearGradient id="admin-trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity=".55" />
            <stop offset="1" stopColor="#8b5cf6" stopOpacity=".03" />
          </linearGradient>
        </defs>
        {ticks.map((tick, index) => {
          const y = 3 + (height - 6) * (1 - tick / geometry.max);
          return (
            <g key={index}>
              <line x1="24" x2={width} y1={y} y2={y} stroke="#173452" strokeWidth="0.6" />
              <text x="20" y={y + 3} textAnchor="end" fontSize="8" fill="#94a3b8">{Number.isInteger(tick) ? tick : tick.toFixed(1)}</text>
            </g>
          );
        })}
        <g transform="translate(24 0)">
          {geometry.area ? <path d={geometry.area} fill="url(#admin-trend-fill)" /> : null}
          {geometry.line ? <path d={geometry.line} fill="none" stroke="#a78bfa" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /> : null}
          {/* A dot per day while there are few enough to read; a 90-day series would just be clutter. */}
          {values.length > 0 && values.length <= 16 ? geometry.points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="2.2" fill="#c4b5fd" />) : null}
        </g>
        {days.length > 0 ? (
          <g fontSize="8" fill="#94a3b8">
            <text x="24" y={height + 11} textAnchor="start">{labelAt(0)}</text>
            <text x={24 + (width - 26) / 2} y={height + 11} textAnchor="middle">{labelAt(Math.floor((days.length - 1) / 2))}</text>
            <text x={width} y={height + 11} textAnchor="end">{labelAt(days.length - 1)}</text>
          </g>
        ) : null}
      </svg>
      {empty ? <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-xs text-slate-400">{empty}</p> : null}
    </div>
  );
}

function SeverityDonut({total, items, available}: {total: number; items: ReadonlyArray<{key: string; label: string; color: string; count: number}>; available: boolean}): React.JSX.Element {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const arcs = donutArcs(items.map(item => ({key: item.key, color: item.color, count: item.count})), radius);
  const label = available ? `${total} events: ${items.map(item => `${item.label} ${item.count}`).join(', ')}` : 'Event data is unavailable';
  return (
    <div className="relative h-24 w-24 shrink-0">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#10233b" strokeWidth="14" />
        {arcs.map(arc => (
          <circle key={arc.key} cx="60" cy="60" r={radius} fill="none" stroke={arc.color} strokeWidth="14" strokeDasharray={`${arc.length} ${circumference - arc.length}`} strokeDashoffset={-arc.offset} />
        ))}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <span className="text-xl font-bold leading-none">{available ? total.toLocaleString('en-US') : '—'}</span>
        <span className="text-[10px] text-slate-300">Events</span>
      </div>
    </div>
  );
}


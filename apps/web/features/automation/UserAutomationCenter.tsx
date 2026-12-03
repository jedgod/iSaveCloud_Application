'use client';

import Link from 'next/link';
import {useEffect, useId, useRef, useState} from 'react';
import type {ElementType, KeyboardEvent} from 'react';
import {
  Activity, ArrowRight, ArrowUp, Check, ChevronDown, ChevronRight, CircleHelp, CircleX, Cloud, CloudUpload, Crosshair, EllipsisVertical, History, Hourglass,
  KeyRound, Layers, LayoutGrid, MapPin, Play, Plus, Radio, ScrollText, Settings, ShieldCheck, ShieldHalf, Smartphone, Users, Workflow, Zap,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {
  AUTOMATION_CATEGORIES, AUTOMATION_STATS, AUTOMATION_TABS, CONNECTED_MODULES, WORKFLOW_TEMPLATES, categoryPercent, donutSegments, totalAutomations,
} from './automation-data';
import {ExecutionTrends} from './ExecutionTrends';
import {MyAutomations} from './MyAutomations';
import {WorkflowBuilder} from './WorkflowBuilder';
import type {BuilderSeed} from './WorkflowBuilder';
import {TriggerSetup} from './TriggerSetup';
import {UserAuthorizations} from './UserAuthorizations';
import {UserHistory} from './UserHistory';
import {UserIntegrations} from './UserIntegrations';
import {UserSettings} from './UserSettings';
import {setAutomationFormat} from './automation-format';
import {AutomationMenuDialogs, AutomationRowMenu, call, useAutomations} from './AutomationRowMenu';
import type {ModuleKind, RecentKind, StatKey, TabKey, TemplateKind, Tone, WorkflowTemplate} from './automation-data';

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
  pink: {bubble: 'bg-pink-500/15 text-pink-300', pill: 'border-pink-400/40 bg-pink-500/10 text-pink-300'},
};

const STAT_ICON: Record<StatKey, ElementType> = {active: Zap, triggers: ShieldHalf, executed: Play, approvals: Hourglass, failed: CircleX, score: ShieldCheck};
const TAB_ICON: Record<TabKey, ElementType> = {overview: LayoutGrid, builder: Workflow, automations: Zap, triggers: Radio, approvals: ShieldCheck, history: History, integrations: Layers, settings: Settings};
const RECENT_ICON: Record<RecentKind, ElementType> = {theft: Crosshair, sim: Smartphone, backup: CloudUpload, login: KeyRound, recovery: Check};
const TEMPLATE_ICON: Record<TemplateKind, ElementType> = {theft: Smartphone, login: ShieldCheck, backup: Cloud, family: Users};
const MODULE_ICON: Record<ModuleKind, ElementType> = {protection: ShieldHalf, devices: Smartphone, recovery: MapPin, backups: CloudUpload, family: Users, activity: Activity};
const STATUS_TONE = {Active: 'teal', Executed: 'green', Pending: 'amber', Failed: 'red', Running: 'blue', Cancelled: 'amber', Disabled: 'violet'} as const;
const KIND_TONE: Record<RecentKind, Tone> = {theft: 'red', sim: 'blue', backup: 'violet', login: 'violet', recovery: 'green'};
const RECENT_COLLAPSED = 4;
const shortTime = (value: string | null) => (value ? new Date(value).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'No runs yet');

export default function UserAutomationCenter(): React.JSX.Element {
  const [tab, setTab] = useState<TabKey>('overview');
  const [template, setTemplate] = useState<WorkflowTemplate | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [seed, setSeed] = useState<BuilderSeed | null>(null);
  const seedKey = seed ? seed.name : '';
  const recent = useAutomations();
  // The date and time format chosen in Settings applies to every automation page, so load it once here.
  useEffect(() => { call<{settings: {general: {timeZone: string | null; dateFormat: 'locale' | 'ymd' | 'dmy' | 'mdy'; timeFormat: 'locale' | '12h' | '24h'}}}>('/automation-settings').then(out => setAutomationFormat(out.settings.general)).catch(() => undefined); }, []);
  const [recentOpen, setRecentOpen] = useState(true);
  const [recentAll, setRecentAll] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const total = totalAutomations();
  const activeTab = AUTOMATION_TABS.find(item => item.key === tab) ?? AUTOMATION_TABS[0];

  const openBuilder = (picked?: WorkflowTemplate) => {
    setTemplate(picked ?? null);
    setEditId(null);
    setSeed(null);
    setTab('builder');
  };

  // Arrow keys, Home and End move between tabs (the WAI-ARIA tabs pattern); only the selected tab is in the tab order.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = AUTOMATION_TABS.length - 1;
    let next = index;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    setTab(AUTOMATION_TABS[next].key);
    tabRefs.current[next]?.focus();
  };

  return (
    <AppShell
      backgroundClassName="bg-[#031426] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-2.5 p-4 xl:h-screen xl:max-w-none xl:gap-2 xl:overflow-hidden xl:px-5 xl:py-3">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-3 xl:flex-1">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
            <Workflow aria-hidden="true" className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight xl:text-[22px]">Automation Center</h1>
              <span
                title="The automation engine is not connected yet. Every figure and workflow on this page is sample content that shows the design."
                className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300">
                Preview · sample data
              </span>
            </div>
            <p className="text-xs text-slate-400 xl:truncate">
              Create, manage, and monitor intelligent workflows that connect your devices, security, backups, recovery, and family protection.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/support" className={ghostButton}>
            <CircleHelp aria-hidden="true" className="h-4 w-4" /> Help
          </Link>
          <Link href="/activity" className={ghostButton}>
            <ScrollText aria-hidden="true" className="h-4 w-4" /> Audit Logs
          </Link>
          <button type="button" onClick={() => openBuilder()} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm! font-semibold! text-white shadow-[0_8px_20px_rgba(124,58,237,.3)] hover:bg-violet-500">
            <Plus aria-hidden="true" className="h-4 w-4" /> Create Automation
          </button>
        </div>
      </header>

      <section aria-label="Automation summary" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {AUTOMATION_STATS.map(stat => {
          const Icon = STAT_ICON[stat.key];
          return (
            <div key={stat.key} className={`${panel} flex items-center gap-3 px-3 py-2`}>
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${TONE[stat.tone].bubble}`}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-2xl font-bold leading-none">{stat.value}</p>
                <p className="mt-1 truncate text-[11px] text-slate-300">{stat.label}</p>
                <span className={`mt-1 inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold ${TONE[stat.tone].pill}`}>
                  {stat.trend === 'up' ? <ArrowUp aria-hidden="true" className="h-2.5 w-2.5" /> : null}
                  {stat.badge}
                </span>
              </div>
            </div>
          );
        })}
      </section>

      <div role="tablist" aria-label="Automation sections" className="flex gap-1.5 overflow-x-auto pb-0.5">
        {AUTOMATION_TABS.map((item, index) => {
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
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3.5 py-1.5 text-sm! font-medium! ${
                selected ? 'border-violet-500 bg-violet-600 text-white' : 'border-[#1b3b59] bg-[#07192d] text-slate-300 hover:bg-white/10'
              }`}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} className="min-h-0 flex-1 xl:overflow-y-auto">
        {tab === 'overview' ? (
          <div className="grid gap-2.5 xl:min-h-full xl:grid-cols-12 xl:grid-rows-[auto_1fr] xl:gap-2">
            <section aria-labelledby={`${baseId}-overview`} className={`${panel} px-3 py-2 xl:col-span-4`}>
              <h2 id={`${baseId}-overview`} className="text-sm font-bold">Automation Overview</h2>
              <div className="flex items-center gap-3">
                <Donut total={total} />
                <div aria-hidden="true" className="self-stretch border-l border-white/15" />
                <div className="min-w-0 flex-1">
                <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Automations by category</h3>
                <ul className="space-y-1 text-xs">
                  {AUTOMATION_CATEGORIES.map(category => (
                    <li key={category.key} className="grid grid-cols-[1fr_auto] items-center gap-3">
                      <span className="flex min-w-0 items-center gap-2 text-slate-200">
                        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{backgroundColor: category.color}} />
                        <span className="truncate">{category.label}</span>
                      </span>
                      <span className="shrink-0 text-right tabular-nums text-slate-300">{category.count} ({categoryPercent(category.count, total)}%)</span>
                    </li>
                  ))}
                </ul>
                </div>
              </div>
            </section>

            <section className={`${panel} relative overflow-hidden bg-[radial-gradient(ellipse_at_80%_40%,rgba(124,58,237,.35),transparent_60%)] p-3 xl:col-span-3`}>
              <HeroArt />
              <div className="relative z-10 flex h-full items-center justify-center text-center">
                <div className="max-w-md [text-shadow:0_1px_8px_rgba(3,20,38,.9)]">
                  <h2 className="text-base font-bold leading-tight">Build Powerful Security Workflows</h2>
                  <p className="mt-1.5 text-sm text-slate-200">
                    Automate responses to device threats, suspicious activity, backup failures, and recovery events across iSaveCloud.
                  </p>
                  <button type="button" onClick={() => openBuilder()} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm! font-semibold! text-white hover:bg-violet-500">
                    Create Automation <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </section>

            <ExecutionTrends />

            <section aria-labelledby={`${baseId}-recent`} className={`${panel} flex flex-col xl:col-span-6`}>
              <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2.5">
                <h2 id={`${baseId}-recent`} className="text-sm font-bold">
                  <button type="button" aria-expanded={recentOpen} aria-controls={`${baseId}-recent-body`} onClick={() => setRecentOpen(value => !value)} className="inline-flex items-center gap-1.5 rounded-md hover:text-sky-200">
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${recentOpen ? '' : '-rotate-90'}`} />
                    Recent Automations{recent.rows?.length ? <span className="text-xs font-medium text-slate-400">({recent.rows.length})</span> : null}
                  </button>
                </h2>
                <button type="button" onClick={() => setTab('history')} className="text-xs! font-semibold! text-sky-300 hover:text-sky-200">View All</button>
              </div>
              <div id={`${baseId}-recent-body`} hidden={!recentOpen}>
              {recent.loadError ? (
                <div role="alert" className="m-3 rounded-lg border border-rose-400/40 bg-rose-500/10 p-3 text-xs text-rose-100">
                  {recent.loadError} <button type="button" onClick={() => void recent.reload()} className="ml-2 font-semibold underline">Try again</button>
                </div>
              ) : recent.rows === null ? (
                <p className="px-3 py-6 text-center text-xs text-slate-400">Loading your automations…</p>
              ) : recent.rows.length === 0 ? (
                <div className="px-3 py-4 text-xs text-slate-300">
                  <p>You have no automations yet. Add one to start:</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {recent.starters.map(starter => (
                      <button key={starter.kind} type="button" disabled={recent.busy} onClick={() => void recent.create(starter.kind)} className="rounded-lg border border-[#31516d] px-2.5 py-1 font-semibold hover:bg-white/10 disabled:opacity-50">+ {starter.title}</button>
                    ))}
                  </div>
                </div>
              ) : (
              <>
              <ul className="flex flex-col divide-y divide-white/5">
                {(recentAll ? recent.rows : recent.rows.slice(0, RECENT_COLLAPSED)).map(item => {
                  const Icon = RECENT_ICON[item.kind];
                  return (
                    <li key={item.id} className="flex min-h-9 items-center gap-2.5 px-3 py-0.5">
                      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${TONE[KIND_TONE[item.kind]].bubble}`}>
                        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1 leading-tight">
                        <p className="truncate text-[13px] font-semibold">{item.title}</p>
                        <p className="truncate text-[11px] text-slate-400">{item.detail}</p>
                      </div>
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${TONE[STATUS_TONE[item.status]].pill}`}>
                        {item.status === 'Executed' ? <Check aria-hidden="true" className="h-3 w-3" /> : item.status === 'Pending' || item.status === 'Running' ? <Hourglass aria-hidden="true" className="h-3 w-3" /> : item.status === 'Failed' ? <CircleX aria-hidden="true" className="h-3 w-3" /> : null}
                        {item.status}
                      </span>
                      <span className="hidden w-[104px] shrink-0 text-right text-xs text-slate-300 xl:block">{shortTime(item.lastRunAt)}</span>
                      <AutomationRowMenu row={item} onSelect={recent.select} />
                    </li>
                  );
                })}
              </ul>
              {recent.rows.length > RECENT_COLLAPSED ? (
                <button type="button" aria-expanded={recentAll} onClick={() => setRecentAll(value => !value)} className="w-full border-t border-white/5 py-1.5 text-xs! font-semibold! text-sky-300 hover:bg-white/5">
                  {recentAll ? 'Show fewer' : `Show ${recent.rows.length - RECENT_COLLAPSED} more`}
                </button>
              ) : null}
              </>
              )}
              </div>
            </section>

            <div className="flex flex-col gap-2.5 xl:col-span-6 xl:gap-2">
              <section aria-labelledby={`${baseId}-templates`} className={`${panel} flex flex-1 flex-col p-3`}>
                <div className="flex items-center justify-between">
                  <h2 id={`${baseId}-templates`} className="text-sm font-bold">Workflow Template Library</h2>
                  <button type="button" onClick={() => openBuilder()} className="text-xs! font-semibold! text-sky-300 hover:text-sky-200">View All</button>
                </div>
                <ul className="mt-2 grid flex-1 gap-2 sm:grid-cols-2">
                  {WORKFLOW_TEMPLATES.map(item => {
                    const Icon = TEMPLATE_ICON[item.kind];
                    return (
                      <li key={item.id} className="flex">
                        <button type="button" onClick={() => openBuilder(item)} className="flex w-full items-center gap-3 rounded-lg border border-[#1b3b59] bg-[#091f36] px-3 py-2 text-left hover:border-violet-400/60 hover:bg-white/5">
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${TONE[item.tone].bubble}`}>
                            <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{item.title}</span>
                            <span title={item.detail} className="block truncate text-xs text-slate-400">{item.detail}</span>
                          </span>
                          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section aria-labelledby={`${baseId}-modules`} className={`${panel} p-3`}>
                <div className="flex items-center justify-between">
                  <h2 id={`${baseId}-modules`} className="text-sm font-bold">Connected Modules</h2>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-400" /> All available
                  </span>
                </div>
                <ul className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {CONNECTED_MODULES.map(item => {
                    const Icon = MODULE_ICON[item.kind];
                    return (
                      <li key={item.kind}>
                        <Link href={item.href} className="flex h-full items-center gap-2 rounded-md border border-[#1b3b59] bg-[#091f36] px-2 py-1 text-[11px] font-medium leading-tight text-slate-200 hover:border-violet-400/60 hover:bg-white/5">
                          <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${TONE[item.tone].bubble}`}>
                            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          <Check aria-hidden="true" className="h-3 w-3 shrink-0 text-emerald-400" strokeWidth={3} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          </div>
        ) : tab === 'builder' ? (
          <WorkflowBuilder key={`${template?.kind ?? 'blank'}:${editId ?? ''}:${seedKey}`} initialTemplateKind={template?.kind ?? null} initialWorkflowId={editId} seed={seed} onOpenApprovals={() => setTab('approvals')} />
        ) : tab === 'settings' ? (
          <UserSettings onOpenTab={next => setTab(next)} />
        ) : tab === 'integrations' ? (
          <UserIntegrations />
        ) : tab === 'history' ? (
          <UserHistory />
        ) : tab === 'approvals' ? (
          <UserAuthorizations />
        ) : tab === 'triggers' ? (
          <TriggerSetup onContinue={next => { setSeed(next); setEditId(null); setTemplate(null); setTab('builder'); }} />
        ) : tab === 'automations' ? (
          <MyAutomations recent={recent} onCreate={() => { setEditId(null); openBuilder(); }} onEditWorkflow={id => { setEditId(id); setSeed(null); setTemplate(null); setTab('builder'); }} />
        ) : (
          <Placeholder title={activeTab.label} description={activeTab.description} template={null} onBackToOverview={() => setTab('overview')} />
        )}
      </div>
      <AutomationMenuDialogs state={recent} />
    </AppShell>
  );
}

function Donut({total}: {total: number}): React.JSX.Element {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const segments = donutSegments(AUTOMATION_CATEGORIES, radius);
  const label = `${total} automations: ${AUTOMATION_CATEGORIES.map(item => `${item.label} ${item.count}`).join(', ')}`;
  return (
    <div className="relative h-[136px] w-[136px] shrink-0">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#10233b" strokeWidth="12" />
        {segments.map(segment => (
          <circle
            key={segment.key}
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke={segment.color}
            strokeWidth="12"
            strokeDasharray={`${segment.length} ${circumference - segment.length}`}
            strokeDashoffset={-segment.offset}
          />
        ))}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <span className="text-3xl font-bold leading-none">{total}</span>
        <span className="text-[10px] text-slate-300">Automations</span>
      </div>
    </div>
  );
}

/** Decorative illustration cropped from the approved design with a transparent background. */
function HeroArt(): React.JSX.Element {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/automation/hero-art.png"
      alt=""
      aria-hidden="true"
      width={768}
      height={449}
      decoding="async"
      className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-center opacity-35"
    />
  );
}

function Placeholder({title, description, template, onBackToOverview}: {title: string; description: string; template: WorkflowTemplate | null; onBackToOverview: () => void}): React.JSX.Element {
  return (
    <section className={`${panel} grid place-items-center px-6 py-14 text-center xl:h-full`}>
      <div className="max-w-md">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-violet-500/15 text-violet-300">
          <Workflow aria-hidden="true" className="h-6 w-6" />
        </span>
        <h2 className="mt-3 text-lg font-bold">{title}</h2>
        <p className="mt-1.5 text-sm text-slate-300">{description}</p>
        {template ? <p className="mt-3 rounded-lg border border-violet-400/30 bg-violet-500/10 px-3 py-2 text-sm text-violet-100">Selected template: <strong>{template.title}</strong>. {template.detail}.</p> : null}
        <p className="mt-3 text-xs text-slate-400">This section is not available yet. The automation engine that would power it is not connected, so nothing here can run.</p>
        <button type="button" onClick={onBackToOverview} className="mt-4 rounded-lg border border-[#1b3b59] px-3.5 py-1.5 text-sm! font-semibold! text-slate-200 hover:bg-white/10">Back to Overview</button>
      </div>
    </section>
  );
}

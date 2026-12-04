'use client';

import {useEffect, useMemo, useState} from 'react';
import type {ElementType} from 'react';
import {ArrowRight, CalendarClock, CloudUpload, CreditCard, Crosshair, KeyRound, MapPin, Search, ShieldCheck, Smartphone, Users, Zap} from 'lucide-react';
import {call} from './AutomationRowMenu';
import {TriggerConfig} from './TriggerConfig';
import {defaultParams} from './workflow-types';
import type {BuilderSeed} from './WorkflowBuilder';
import type {Catalog, DeviceOption, Definition, Schedule, Step} from './workflow-types';

const ICON: Record<string, ElementType> = {login: KeyRound, theft: Crosshair, sim: Smartphone, device: Smartphone, location: MapPin, backup: CloudUpload, family: Users, plan: CreditCard, schedule: CalendarClock};
const CATEGORY_ICON: Record<string, ElementType> = {'Security & Account': ShieldCheck, 'Device Protection': Smartphone, 'Cloud Storage & Backup': CloudUpload, 'Family & Alerts': Users};
const panel = 'rounded-xl border border-[#1b3b59] bg-[#07192d]';

/**
 * Triggers: choose the event that starts an automation, then say which of your registered devices it covers, how often it may fire,
 * in which time window, which checks apply and how you are told. "Continue" hands the result to the Workflow Builder as an unsaved draft.
 */
export function TriggerSetup({onContinue}: {onContinue: (seed: BuilderSeed) => void}): React.JSX.Element {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [devices, setDevices] = useState<DeviceOption[] | null>(null);
  const [error, setError] = useState('');
  const [devicesError, setDevicesError] = useState('');
  const [category, setCategory] = useState<string>('');
  const [query, setQuery] = useState('');
  const [trigger, setTrigger] = useState<Step | null>(null);
  const [schedule, setSchedule] = useState<Schedule | undefined>();
  const [conditions, setConditions] = useState<string[]>([]);
  const [notifications, setNotifications] = useState({email: true, push: true});

  useEffect(() => {
    let live = true;
    call<Catalog>('/automation-workflows/catalog').then(out => { if (live) { setCatalog(out); setCategory(out.categories[0] ?? ''); } }).catch(cause => { if (live) setError(cause instanceof Error ? cause.message : 'Triggers are unavailable.'); });
    call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => { if (live) setDevices(out.devices); }).catch(cause => { if (live) setDevicesError(cause instanceof Error ? cause.message : 'Your devices are unavailable.'); });
    return () => { live = false; };
  }, []);

  const searching = query.trim().length > 0;
  const shown = useMemo(() => (catalog?.triggers ?? []).filter(item => (searching ? `${item.label} ${item.hint} ${item.group}`.toLowerCase().includes(query.trim().toLowerCase()) : item.group === category)), [catalog, category, query, searching]);
  const selected = trigger ? catalog?.triggers.find(item => item.id === trigger.type) : undefined;

  function choose(id: string) {
    const item = catalog?.triggers.find(entry => entry.id === id);
    setTrigger({type: id, ...(defaultParams(item) ? {params: defaultParams(item)} : {})});
    setSchedule(id === 'SCHEDULE' ? {mode: 'daily', time: '02:00'} : undefined);
  }
  const needsDevices = Boolean(trigger?.settings?.devices && trigger.settings.devices.length === 0);

  function proceed() {
    if (!trigger || !selected) return;
    const definition: Definition = {trigger, conditions: conditions.map(type => ({type})), actions: [], ...(schedule ? {schedule} : {}), notifications};
    onContinue({name: selected.label, description: `Starts when: ${selected.hint}`, definition});
  }

  if (error) return <div role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-100">{error} <button type="button" onClick={() => window.location.reload()} className="ml-2 font-semibold underline">Try again</button></div>;
  if (!catalog) return <p className="grid place-items-center py-16 text-sm text-slate-400">Loading triggers…</p>;

  return (
    <div className="grid gap-2.5 xl:grid-cols-[230px_minmax(0,1fr)_340px]">
      <nav aria-label="Trigger categories" className={`${panel} space-y-2 p-3`}>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <input type="search" aria-label="Search triggers" placeholder="Search triggers…" value={query} onChange={event => setQuery(event.target.value)} className="w-full rounded-lg border border-[#31516d] bg-[#04101e] py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-500" />
        </div>
        <ul className="space-y-1">
          {catalog.categories.map(name => {
            const Icon = CATEGORY_ICON[name] ?? Zap;
            const active = !searching && name === category;
            return (
              <li key={name}>
                <button type="button" aria-current={active} onClick={() => { setQuery(''); setCategory(name); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${active ? 'bg-violet-600/30 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-violet-300" /> <span className="flex-1">{name}</span>
                  <span className="text-xs text-slate-400">{catalog.triggers.filter(item => item.group === name).length}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <section aria-label="Available triggers" className={`${panel} p-3`}>
        <h2 className="text-sm font-bold">{searching ? `Results for “${query.trim()}”` : category}</h2>
        <p className="text-xs text-slate-400">Choose the event that starts your automation.</p>
        {shown.length === 0 ? <p className="mt-6 text-center text-sm text-slate-400">No triggers match your search.</p> : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {shown.map(item => {
              const Icon = ICON[item.icon ?? ''] ?? Zap;
              const active = trigger?.type === item.id;
              return (
                <li key={item.id}>
                  <button type="button" aria-pressed={active} onClick={() => choose(item.id)} className={`flex h-full w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left hover:bg-white/5 ${active ? 'border-violet-400 bg-violet-500/10' : 'border-[#1b3b59] bg-[#091f36]'}`}>
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-sky-400/40 bg-sky-500/10 text-sky-300"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{item.label}</span>
                      <span className="block text-xs text-slate-400">{item.hint}</span>
                      {searching ? <span className="mt-1 block text-[10px] uppercase tracking-wide text-slate-500">{item.group}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <aside aria-label="Trigger settings" className={`${panel} space-y-3 p-3`}>
        <h2 className="text-sm font-bold">Trigger settings</h2>
        {!trigger || !selected ? <p className="text-xs text-slate-400">Select a trigger to set it up.</p> : (
          <>
            <p className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1.5 text-sm font-semibold text-sky-200">{selected.label}</p>
            <TriggerConfig item={selected} trigger={trigger} schedule={schedule} devices={devices} devicesError={devicesError} onTrigger={setTrigger} onSchedule={setSchedule} />

            <section className="space-y-1">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Conditions</h4>
              {catalog.conditions.map(item => (
                <label key={item.id} className="flex items-start gap-2 text-xs" title={item.hint}>
                  <input type="checkbox" className="mt-0.5" checked={conditions.includes(item.id)} onChange={event => setConditions(current => (event.target.checked ? [...current, item.id] : current.filter(entry => entry !== item.id)))} /> {item.label}
                </label>
              ))}
              <p className="text-[11px] text-slate-500">Actions that protect a device always require “Device ownership is verified”.</p>
            </section>

            <section className="space-y-1">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Notification preferences</h4>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notifications.email} onChange={event => setNotifications(current => ({...current, email: event.target.checked}))} /> Email me</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notifications.push} onChange={event => setNotifications(current => ({...current, push: event.target.checked}))} /> Push notification</label>
            </section>

            <button type="button" disabled={needsDevices} onClick={proceed} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50">
              Continue in Workflow Builder <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>
            <p className="text-[11px] text-slate-500">Nothing is saved yet. You add the actions in the builder, then save, test and activate.</p>
          </>
        )}
      </aside>
    </div>
  );
}

'use client';

import {useEffect, useMemo, useState} from 'react';
import {ArrowLeft, ArrowRight, Check, CloudUpload, FlaskConical, Play, Save, ShieldCheck, Smartphone, Users} from 'lucide-react';
import type {ElementType} from 'react';
import {call} from './AutomationRowMenu';
import {TriggerConfig} from './TriggerConfig';
import {defaultParams, emptyDefinition} from './workflow-types';
import type {BuilderSeed} from './WorkflowBuilder';
import type {Catalog, DeviceOption, Definition, Step, Template} from './workflow-types';

type Saved = {id: string; status: 'DRAFT' | 'ACTIVE' | 'PAUSED'; tested: boolean; permissions: string[]};
type Integration = {id: string; group: string; name: string; status: 'connected' | 'attention' | 'not_connected' | 'unavailable'; statusLabel: string};
type Settings = {general: {defaultDevices: 'all' | string[]}; execution: {defaultScheduleTime: string}};

const STEPS = ['Template', 'Trigger', 'Conditions', 'Actions', 'Integrations & permissions', 'Review & activate'];
const CARDS: Array<{label: string; hint: string; group: string; Icon: ElementType; color: string}> = [
  {label: 'Security protection', hint: 'Login alerts, SIM changes and suspicious activity.', group: 'Security & Account', Icon: ShieldCheck, color: 'text-violet-300'},
  {label: 'Device protection', hint: 'Device incidents, recovery and protection status.', group: 'Device Protection', Icon: Smartphone, color: 'text-sky-300'},
  {label: 'Cloud backup', hint: 'Backup schedules, failures and storage warnings.', group: 'Cloud Storage & Backup', Icon: CloudUpload, color: 'text-teal-300'},
  {label: 'Family & alerts', hint: 'Trusted contacts and emergency notifications.', group: 'Family & Alerts', Icon: Users, color: 'text-amber-300'},
];
const PILL = {
  connected: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', attention: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
  not_connected: 'border-slate-400/40 bg-slate-500/10 text-slate-300', unavailable: 'border-slate-500/40 text-slate-400',
} as const;
const field = 'w-full rounded-lg border border-[#31516d] bg-[#04101e] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500';
const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';
const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Guided creation: six short steps instead of a canvas. It uses the same service as the canvas: the draft is saved, tested, its
 * permissions reviewed and accepted, and workflows with sensitive actions wait for your explicit approval before they switch on.
 */
export function AutomationWizard({initialTemplateId, onOpenCanvas, onOpenApprovals, onOpenIntegrations, onFinished}: {
  initialTemplateId?: string | null; onOpenCanvas: (seed: BuilderSeed) => void; onOpenApprovals: () => void; onOpenIntegrations: () => void; onFinished: () => void;
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [devices, setDevices] = useState<DeviceOption[] | null>(null);
  const [integrations, setIntegrations] = useState<Integration[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState(1);
  const [group, setGroup] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [def, setDef] = useState<Definition>(emptyDefinition);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [dirty, setDirty] = useState(true);
  const [plan, setPlan] = useState<string[] | null>(null);
  const [accepted, setAccepted] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{tone: 'ok' | 'error' | 'wait'; text: string} | null>(null);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    let live = true;
    call<Catalog>('/automation-workflows/catalog').then(out => { if (live) setCatalog(out); }).catch(cause => { if (live) setLoadError(cause instanceof Error ? cause.message : 'The wizard is unavailable.'); });
    call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => { if (live) setDevices(out.devices); }).catch(() => { if (live) setDevices([]); });
    call<{items: Integration[]}>('/automation-integrations').then(out => { if (live) setIntegrations(out.items); }).catch(() => { if (live) setIntegrations([]); });
    call<{settings: Settings}>('/automation-settings').then(out => { if (live) setSettings(out.settings); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const byId = useMemo(() => ({
    trigger: new Map((catalog?.triggers ?? []).map(item => [item.id, item])), condition: new Map((catalog?.conditions ?? []).map(item => [item.id, item])), action: new Map((catalog?.actions ?? []).map(item => [item.id, item])),
  }), [catalog]);

  const touch = (next: Definition) => { setDef(next); setDirty(true); setPlan(null); setAccepted([]); setNotice(null); setWaiting(false); };
  const applyTemplate = (template: Template) => { setName(template.name); setDescription(template.description); touch({...emptyDefinition(), ...template.definition}); };

  // A template picked on the dashboard starts the wizard with that template filled in.
  const initial = useMemo(() => (initialTemplateId && catalog ? catalog.templates.find(item => item.id === initialTemplateId) : undefined), [initialTemplateId, catalog]);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (initial && !started) { applyTemplate(initial); setGroup(catalog?.triggers.find(item => item.id === initial.definition.trigger?.type)?.group ?? ''); setStarted(true); setStep(2); }
  }, [initial, started, catalog]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError) return <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-100">{loadError}</p>;
  if (!catalog) return <p className="py-16 text-center text-sm text-slate-400">Loading…</p>;

  const triggerItem = def.trigger ? byId.trigger.get(def.trigger.type) : undefined;
  const sensitive = def.actions.some(action => byId.action.get(action.type)?.sensitive);
  const permissions = [...new Set(def.actions.flatMap(action => byId.action.get(action.type)?.permissions ?? []))].sort();
  const permissionLabel = (id: string) => catalog.permissions.find(item => item.id === id)?.label ?? id;
  const devicesOk = !def.trigger?.settings?.devices || def.trigger.settings.devices.length > 0;
  const valid = [true, Boolean(def.trigger) && Boolean(triggerItem), devicesOk, def.actions.length > 0, true, Boolean(name.trim()) && def.actions.length > 0 && Boolean(def.trigger)][step - 1];
  const tested = Boolean(saved?.tested && !dirty && plan);
  const allAccepted = permissions.every(id => accepted.includes(id));

  function pickTrigger(id: string) {
    const item = byId.trigger.get(id);
    const params = defaultParams(item);
    const preferred = settings?.general.defaultDevices;
    const trigger: Step = {type: id, ...(params ? {params} : {}), ...(item?.deviceScoped && Array.isArray(preferred) && preferred.length ? {settings: {devices: preferred}} : {})};
    touch({...def, trigger, schedule: id === 'SCHEDULE' ? {mode: 'daily', time: settings?.execution.defaultScheduleTime ?? '02:00'} : undefined});
    if (!name.trim() && item) setName(item.label);
  }
  function toggle(kind: 'conditions' | 'actions', id: string, on: boolean) {
    let next = {...def, [kind]: on ? [...def[kind], {type: id}] : def[kind].filter(entry => entry.type !== id)} as Definition;
    if (kind === 'actions') {
      // Actions that protect a device always need verified ownership, so that check is added for you and cannot be removed while it is needed.
      const needed = [...new Set(next.actions.flatMap(action => byId.action.get(action.type)?.needs ?? []))];
      next = {...next, conditions: [...next.conditions, ...needed.filter(need => !next.conditions.some(entry => entry.type === need)).map(type => ({type}))]};
    }
    if (next.conditions.length + next.actions.length + 1 > catalog!.maxSteps) { setNotice({tone: 'error', text: `A workflow can have at most ${catalog!.maxSteps} steps.`}); return; }
    touch(next);
  }
  const required = (id: string) => def.actions.some(action => byId.action.get(action.type)?.needs?.includes(id));

  async function persist(): Promise<Saved | null> {
    try {
      const out = await call<{workflow: Saved}>(saved ? `/automation-workflows/${saved.id}` : '/automation-workflows', {method: saved ? 'PUT' : 'POST', body: {name, description, definition: def}});
      setSaved(out.workflow); setDirty(false); return out.workflow;
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'Could not save the workflow.'}); return null; }
  }
  async function saveDraft() {
    setBusy('save'); const out = await persist(); setBusy('');
    if (out) setNotice({tone: 'ok', text: 'Draft saved. Find it in Automations.'});
  }
  async function test() {
    setBusy('test'); setNotice(null);
    const current = dirty || !saved ? await persist() : saved;
    if (current) {
      try {
        const out = await call<{plan: string[]; message: string}>(`/automation-workflows/${current.id}/test`, {method: 'POST', body: {}});
        setPlan(out.plan); setSaved({...current, tested: true}); setNotice({tone: 'ok', text: out.message});
      } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'The test could not be completed.'}); }
    }
    setBusy('');
  }
  async function activate() {
    if (!saved) return;
    setBusy('activate'); setNotice(null);
    try {
      const out = await call<{workflow?: Saved; authorizationRequired?: boolean; message: string}>(`/automation-workflows/${saved.id}/activate`, {method: 'POST', body: {acknowledgedPermissions: accepted}});
      if (out.authorizationRequired || !out.workflow) { setWaiting(true); setNotice({tone: 'wait', text: out.message}); }
      else { setSaved(out.workflow); setNotice({tone: 'ok', text: out.message}); }
    } catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'Could not activate the workflow.'}); }
    setBusy('');
  }

  const category = CARDS.find(card => card.group === group);
  const triggersShown = catalog.triggers.filter(item => !group || item.group === group);
  const templatesShown = catalog.templates.filter(template => !group || byId.trigger.get(template.definition.trigger?.type ?? '')?.group === group);
  const finished = saved?.status === 'ACTIVE';

  const relevant = (integrations ?? []).filter(item => {
    const types = new Set(def.actions.map(action => action.type));
    if (item.id === 'notify:email' || item.id === 'notify:push') return types.has('NOTIFY_OWNER') || types.has('SEND_REMINDER');
    if (item.id === 'notify:sms') return false;
    if (item.id === 'family:contacts') return types.has('NOTIFY_TRUSTED_CONTACTS');
    if (item.id.startsWith('device:')) return types.has('REQUEST_DEVICE_PROTECTION') || types.has('START_BACKUP') || types.has('OPEN_RECOVERY_CASE') || Boolean(triggerItem?.deviceScoped);
    return false;
  }).filter(item => !item.id.startsWith('device:') || !def.trigger?.settings?.devices || def.trigger.settings.devices.includes(item.id.slice(7)));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <div className="rounded-xl border border-[#1b3b59] bg-[#07192d] p-4">
        <div className="flex items-center justify-between gap-2"><h2 className="text-base font-bold">Create an automation</h2><span className="rounded-full border border-sky-400/40 bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-300">Step {step} of 6</span></div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={1} aria-valuemax={6} aria-valuenow={step} aria-label="Wizard progress"><div className="h-full bg-violet-500 transition-all" style={{width: `${(step / 6) * 100}%`}} /></div>
        <ol aria-label="Steps" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">{STEPS.map((label, index) => <li key={label} aria-current={step === index + 1 ? 'step' : undefined} className={step === index + 1 ? 'font-bold text-violet-200' : step > index + 1 ? 'text-emerald-300' : ''}>{index + 1}. {label}</li>)}</ol>

        <div className="mt-4 min-h-[260px]">
          {step === 1 ? (
            <div>
              <h3 className="text-sm font-bold">What would you like to automate?</h3>
              <p className="text-xs text-slate-400">Choose a template to get started.</p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {CARDS.map(card => (
                  <li key={card.group}><button type="button" aria-pressed={group === card.group} onClick={() => setGroup(card.group)} className={`flex h-full w-full flex-col gap-1 rounded-lg border p-3 text-left hover:bg-white/5 ${group === card.group ? 'border-violet-400 bg-violet-500/10' : 'border-[#1b3b59] bg-[#091f36]'}`}>
                    <card.Icon aria-hidden="true" className={`h-5 w-5 ${card.color}`} /><span className="text-sm font-bold">{card.label}</span><span className="text-xs text-slate-400">{card.hint}</span>
                  </button></li>
                ))}
              </ul>
              {group ? (
                <div className="mt-3">
                  <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{category?.label} templates</h4>
                  <ul className="mt-1 space-y-1">
                    {templatesShown.map(template => <li key={template.id}><button type="button" onClick={() => { applyTemplate(template); setStep(2); }} className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#1b3b59] px-3 py-2 text-left text-sm hover:border-violet-400/60 hover:bg-white/5"><span><strong>{template.name}</strong><span className="block text-xs text-slate-400">{template.description}</span></span><ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" /></button></li>)}
                    <li><button type="button" onClick={() => { touch(emptyDefinition()); setName(''); setDescription(''); setStep(2); }} className="w-full rounded-lg border border-dashed border-white/20 px-3 py-2 text-left text-sm hover:bg-white/5">Start from scratch in this category</button></li>
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-3">
              <div><h3 className="text-sm font-bold">What should start it?</h3><p className="text-xs text-slate-400">Choose the event that starts the automation{category ? ` (${category.label})` : ''}.</p></div>
              <ul className="grid gap-2 sm:grid-cols-2">
                {triggersShown.map(item => <li key={item.id}><button type="button" aria-pressed={def.trigger?.type === item.id} onClick={() => pickTrigger(item.id)} className={`h-full w-full rounded-lg border p-2.5 text-left hover:bg-white/5 ${def.trigger?.type === item.id ? 'border-violet-400 bg-violet-500/10' : 'border-[#1b3b59] bg-[#091f36]'}`}><span className="block text-sm font-semibold">{item.label}</span><span className="block text-xs text-slate-400">{item.hint}</span></button></li>)}
              </ul>
              {group ? <button type="button" className="text-xs font-semibold text-sky-300" onClick={() => setGroup('')}>Show triggers from every category</button> : null}
              {def.trigger && triggerItem ? <div className="rounded-lg border border-[#1b3b59] p-3"><TriggerConfig part="when" item={triggerItem} trigger={def.trigger} schedule={def.schedule} devices={devices} onTrigger={next => touch({...def, trigger: next})} onSchedule={next => touch({...def, schedule: next})} /></div> : null}
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3">
              <div><h3 className="text-sm font-bold">When should it apply?</h3><p className="text-xs text-slate-400">Choose the device, event conditions and execution rules.</p></div>
              {def.trigger && triggerItem ? <div className="rounded-lg border border-[#1b3b59] p-3"><TriggerConfig part="limits" item={triggerItem} trigger={def.trigger} schedule={def.schedule} devices={devices} onTrigger={next => touch({...def, trigger: next})} onSchedule={next => touch({...def, schedule: next})} /></div> : null}
              {def.trigger?.type === 'SCHEDULE' || !triggerItem?.deviceScoped ? <p className="text-xs text-slate-400">This trigger is not tied to one device.</p> : null}
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Conditions</h4>
                {catalog.conditions.map(item => (
                  <label key={item.id} className="mt-1 flex items-start gap-2 text-sm" title={item.hint}><input type="checkbox" className="mt-1" checked={def.conditions.some(entry => entry.type === item.id)} disabled={required(item.id)} onChange={event => toggle('conditions', item.id, event.target.checked)} /><span>{item.label}<span className="block text-xs text-slate-400">{required(item.id) ? 'Required by a protection action you chose.' : item.hint}</span></span></label>
                ))}
              </div>
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Notification preferences</h4>
                <label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" checked={def.notifications?.email !== false} onChange={event => touch({...def, notifications: {email: event.target.checked, push: def.notifications?.push !== false}})} /> Email me</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={def.notifications?.push !== false} onChange={event => touch({...def, notifications: {email: def.notifications?.email !== false, push: event.target.checked}})} /> Push notification</label>
              </div>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-2">
              <div><h3 className="text-sm font-bold">What should iSaveCloud do?</h3><p className="text-xs text-slate-400">Choose what happens when the trigger occurs. Sensitive actions need your approval before the workflow switches on.</p></div>
              {catalog.actions.map(item => (
                <label key={item.id} className={`flex items-start gap-2 rounded-lg border p-2.5 text-sm ${def.actions.some(entry => entry.type === item.id) ? 'border-violet-400 bg-violet-500/10' : 'border-[#1b3b59]'}`}>
                  <input type="checkbox" className="mt-1" checked={def.actions.some(entry => entry.type === item.id)} onChange={event => toggle('actions', item.id, event.target.checked)} />
                  <span><strong>{item.label}</strong>{item.sensitive ? <span className="ml-2 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-300">sensitive</span> : null}{item.executable === false ? <span className="ml-2 rounded bg-slate-500/20 px-1 text-[10px] font-semibold text-slate-300" title="This action is not connected yet. A run would fail at this step.">not connected yet</span> : null}<span className="block text-xs text-slate-400">{item.hint}</span>{item.needs?.length ? <span className="block text-[11px] text-slate-500">Adds “Device ownership is verified” automatically.</span> : null}</span>
                </label>
              ))}
            </div>
          ) : null}

          {step === 5 ? (
            <div className="space-y-3">
              <div><h3 className="text-sm font-bold">What access is required?</h3><p className="text-xs text-slate-400">The services this workflow uses and what it will be allowed to do.</p></div>
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Permissions it needs</h4>
                {permissions.length ? <ul className="mt-1 space-y-1 text-sm">{permissions.map(id => <li key={id} className="flex items-center gap-2"><Check aria-hidden="true" className="h-3.5 w-3.5 text-violet-300" />{permissionLabel(id)}</li>)}</ul> : <p className="mt-1 text-xs text-slate-400">Choose an action first.</p>}
              </div>
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Connections it uses</h4>
                {integrations === null ? <p className="mt-1 text-xs text-slate-400">Checking…</p> : relevant.length === 0 ? <p className="mt-1 text-xs text-slate-400">This workflow needs no connected service.</p> : (
                  <ul className="mt-1 space-y-1">{relevant.map(item => <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#1b3b59] px-2.5 py-1.5 text-sm"><span>{item.name}</span><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL[item.status]}`}>{item.statusLabel}</span></li>)}</ul>
                )}
                {relevant.some(item => item.status !== 'connected') ? <p className="mt-1 text-xs text-amber-200">Some connections need attention. The workflow can still be saved, but those steps cannot work until they are fixed. <button type="button" onClick={onOpenIntegrations} className="font-semibold underline">Open Integrations</button></p> : null}
              </div>
            </div>
          ) : null}

          {step === 6 ? (
            <div className="space-y-3">
              <div><h3 className="text-sm font-bold">Am I ready to enable it?</h3></div>
              <label className="block text-xs text-slate-300">Name<input className={`${field} mt-1`} value={name} maxLength={120} onChange={event => { setName(event.target.value); setDirty(true); setPlan(null); setAccepted([]); }} /></label>
              <label className="block text-xs text-slate-300">Description (optional)<input className={`${field} mt-1`} value={description} maxLength={300} onChange={event => { setDescription(event.target.value); setDirty(true); setPlan(null); setAccepted([]); }} /></label>
              <div className="rounded-lg border border-[#1b3b59] p-3 text-sm">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Workflow summary</p>
                <ol className="mt-1 space-y-0.5 text-xs">
                  <li><strong>When:</strong> {triggerItem?.label ?? '—'}{def.trigger?.settings?.devices ? ` on ${def.trigger.settings.devices.length} chosen device(s)` : ''}{def.schedule ? ` (${def.schedule.mode} at ${def.schedule.time})` : ''}</li>
                  {def.conditions.map(entry => <li key={entry.type}><strong>Check:</strong> {byId.condition.get(entry.type)?.label}</li>)}
                  {def.actions.map(entry => <li key={entry.type}><strong>Then:</strong> {byId.action.get(entry.type)?.label}</li>)}
                </ol>
                <p className="mt-2 text-xs text-slate-400">Expected effect: when the trigger occurs and the checks pass, the actions above are requested. Each result is recorded in History, and an action counts as done only when it is confirmed.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ghost} disabled={!valid || Boolean(busy) || finished} onClick={() => void saveDraft()}><Save aria-hidden="true" className="h-4 w-4" /> {busy === 'save' ? 'Saving…' : 'Save as draft'}</button>
                <button type="button" className={ghost} disabled={!valid || Boolean(busy) || finished} onClick={() => void test()}><FlaskConical aria-hidden="true" className="h-4 w-4" /> {busy === 'test' ? 'Testing…' : 'Test workflow'}</button>
              </div>
              {plan ? <div><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Test result</p><ol className="mt-1 space-y-1 text-xs">{plan.map((line, index) => <li key={index} className="rounded border border-white/10 px-2 py-1">{line}</li>)}</ol><p className="mt-1 text-[11px] text-slate-400">Nothing was executed. The test only checks the workflow.</p></div> : null}
              {tested && permissions.length ? (
                <div><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Accept the permissions</p>{permissions.map(id => <label key={id} className="mt-1 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" disabled={finished || waiting} checked={accepted.includes(id)} onChange={event => setAccepted(current => (event.target.checked ? [...current, id] : current.filter(item => item !== id)))} /> {permissionLabel(id)}</label>)}</div>
              ) : null}
              {sensitive ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100">This workflow has sensitive actions. It will not switch on until you approve it in Approvals with fresh verification.</p> : null}
              {!finished && !waiting ? <button type="button" className={primary} disabled={!tested || !allAccepted || Boolean(busy)} onClick={() => void activate()}><Play aria-hidden="true" className="h-4 w-4" /> {busy === 'activate' ? 'Working…' : sensitive ? 'Request approval to activate' : 'Activate workflow'}</button> : null}
              {waiting ? <button type="button" className={primary} onClick={onOpenApprovals}>Open Approvals</button> : null}
              {finished ? <div className="space-y-2"><p className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-2 text-sm text-emerald-100">Your workflow is active. It appears in Automations.</p><button type="button" className={primary} onClick={onFinished}>Go to Automations</button></div> : null}
            </div>
          ) : null}
        </div>

        {notice ? <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`mt-3 rounded-lg border px-3 py-2 text-xs ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : notice.tone === 'wait' ? 'border-amber-400/40 bg-amber-500/10 text-amber-100' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'}`}>{notice.text}</p> : null}

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
          <p className="text-xs text-slate-400">You can customize this workflow later.{def.trigger && def.actions.length ? <> <button type="button" className="font-semibold text-sky-300 underline" onClick={() => onOpenCanvas({name, description, definition: def})}>Open in the advanced canvas</button></> : null}</p>
          <div className="flex gap-2">
            <button type="button" className={ghost} disabled={step === 1 || Boolean(busy) || finished} onClick={() => setStep(step - 1)}><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back</button>
            {step < 6 ? <button type="button" className={primary} disabled={!valid || (step === 1 && false)} onClick={() => setStep(step + 1)}>Next <ArrowRight aria-hidden="true" className="h-4 w-4" /></button> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';

import {useCallback, useEffect, useId, useMemo, useState} from 'react';
import type {ElementType} from 'react';
import {
  ArrowDown, ArrowUp, Bell, CalendarClock, Check, CircleAlert, Cloud, CloudUpload, Crosshair, CreditCard, FilePlus2, FlaskConical, GitBranch, KeyRound, LifeBuoy,
  Lock, MessageSquare, Play, Plus, Save, Search, ShieldCheck, Smartphone, Trash2, Users, X, Zap,
} from 'lucide-react';
import {call} from './AutomationRowMenu';
import {TriggerConfig} from './TriggerConfig';
import {emptyDefinition} from './workflow-types';
import type {Catalog, DeviceOption, Definition, Item, Step, Template} from './workflow-types';

type Saved = {id: string; name: string; description: string; definition: Definition; status: 'DRAFT' | 'ACTIVE' | 'PAUSED'; version: number; tested: boolean; activatedAt: string | null; permissions: string[]};
type TestResult = {message: string; plan: string[]};
type Notice = {tone: 'ok' | 'error'; text: string};

/** The overview's template cards map to the server's templates. */
const OVERVIEW_TEMPLATE: Record<string, string> = {theft: 'protect-stolen-device', login: 'unusual-login', backup: 'auto-backup', family: 'family-location'};

const ICON: Record<string, ElementType> = {
  theft: Crosshair, sim: Smartphone, login: KeyRound, backup: CloudUpload, device: Smartphone, family: Users, plan: CreditCard, schedule: CalendarClock,
  OPEN_RECOVERY_CASE: LifeBuoy, NOTIFY_OWNER: Bell, NOTIFY_TRUSTED_CONTACTS: MessageSquare, REQUEST_DEVICE_PROTECTION: Lock, PRESERVE_EVIDENCE: FilePlus2,
  START_BACKUP: Cloud, REQUIRE_STEP_UP_AUTH: KeyRound, SEND_REMINDER: Bell,
  OWNERSHIP_VERIFIED: ShieldCheck, PROTECTION_ELIGIBLE: ShieldCheck, HIGH_RISK: CircleAlert, OUTSIDE_QUIET_HOURS: CalendarClock,
};
const SECTION_TONE = {
  trigger: 'border-sky-400/50 bg-sky-500/10 text-sky-300',
  condition: 'border-amber-400/50 bg-amber-500/10 text-amber-300',
  action: 'border-emerald-400/50 bg-emerald-500/10 text-emerald-300',
} as const;
type Section = keyof typeof SECTION_TONE;

const field = 'w-full rounded-lg border border-[#31516d] bg-[#04101e] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500';
const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold text-slate-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';
const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Workflow Builder for customers. Journey: name it, choose a trigger, add checks and actions, test it, review permissions, activate.
 * Drafts, tests and activation are stored by the service; nothing here claims a workflow is saved or active until the service says so.
 */
export type BuilderSeed = {name: string; description: string; definition: Definition};

export function WorkflowBuilder({initialTemplateKind, initialWorkflowId, seed, onOpenApprovals}: {initialTemplateKind?: string | null; initialWorkflowId?: string | null; seed?: BuilderSeed | null; onOpenApprovals?: () => void}): React.JSX.Element {
  const baseId = useId();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mine, setMine] = useState<Saved[]>([]);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [def, setDef] = useState<Definition>(emptyDefinition);
  const [dirty, setDirty] = useState(false);
  const [accepted, setAccepted] = useState<string[]>([]);
  const [result, setResult] = useState<TestResult | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState('');
  const [search, setSearch] = useState('');
  const [dropping, setDropping] = useState(false);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [devices, setDevices] = useState<DeviceOption[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  useEffect(() => {
    let live = true;
    call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => { if (live) setDevices(out.devices); }).catch(error => { if (live) setDevicesError(error instanceof Error ? error.message : 'Your devices are unavailable.'); });
    return () => { live = false; };
  }, []);

  const loadMine = useCallback(async () => {
    const body = await call<{workflows: Saved[]}>('/automation-workflows');
    setMine(body.workflows);
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([call<Catalog>('/automation-workflows/catalog'), call<{workflows: Saved[]}>('/automation-workflows')])
      .then(([cat, list]) => { if (live) { setCatalog(cat); setMine(list.workflows); } })
      .catch(error => { if (live) setLoadError(error instanceof Error ? error.message : 'The builder is unavailable.'); });
    return () => { live = false; };
  }, []);

  const byId = useMemo(() => {
    const index = (list: Item[] = []) => new Map(list.map(item => [item.id, item]));
    return {trigger: index(catalog?.triggers), condition: index(catalog?.conditions), action: index(catalog?.actions)};
  }, [catalog]);

  const permissions = useMemo(() => {
    const set = new Set<string>();
    for (const step of def.actions) byId.action.get(step.type)?.permissions?.forEach(id => set.add(id));
    return [...set].sort();
  }, [def.actions, byId]);
  const permissionLabel = (id: string) => catalog?.permissions.find(item => item.id === id)?.label ?? id;

  const change = (next: Definition | ((current: Definition) => Definition)) => {
    setDef(next); setDirty(true); setResult(null); setAccepted([]); setNotice(null); setAwaitingApproval(false);
  };
  const apply = (template: Template) => {
    setSaved(null); setName(template.name); setDescription(template.description);
    setDef({...emptyDefinition(), ...template.definition}); setDirty(true); setResult(null); setAccepted([]); setNotice(null);
  };
  const open = (workflow: Saved | null) => {
    setSaved(workflow); setName(workflow?.name ?? ''); setDescription(workflow?.description ?? ''); setDef(workflow ? {...emptyDefinition(), ...workflow.definition} : emptyDefinition());
    setDirty(false); setResult(null); setAccepted([]); setNotice(null); setAwaitingApproval(false);
  };

  const appliedTemplate = useMemo(() => initialTemplateKind && catalog ? catalog.templates.find(item => item.id === OVERVIEW_TEMPLATE[initialTemplateKind]) : undefined, [initialTemplateKind, catalog]);
  useEffect(() => { if (appliedTemplate) apply(appliedTemplate); }, [appliedTemplate]); // eslint-disable-line react-hooks/exhaustive-deps

  // A trigger configured in the Triggers tab arrives here as an unsaved draft, so nothing is saved until the person saves it.
  const [seeded, setSeeded] = useState(false);
  useEffect(() => { if (seed && catalog && !seeded) { apply({id: 'seed', ...seed}); setSeeded(true); } }, [seed, catalog, seeded]); // eslint-disable-line react-hooks/exhaustive-deps

  const wanted = useMemo(() => (initialWorkflowId ? mine.find(item => item.id === initialWorkflowId) : undefined), [initialWorkflowId, mine]);
  const [openedId, setOpenedId] = useState<string | null>(null);
  useEffect(() => { if (wanted && openedId !== wanted.id) { open(wanted); setOpenedId(wanted.id); } }, [wanted, openedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (section: Section, id: string) => {
    if (!catalog) return;
    const defaults = (item?: Item) => item?.params ? {params: Object.fromEntries(Object.entries(item.params).map(([key, rule]) => [key, rule.default]))} : {};
    change(current => {
      if (section === 'trigger') {
        const item = byId.trigger.get(id);
        return {...current, trigger: {type: id, ...defaults(item)}, schedule: id === 'SCHEDULE' ? current.schedule ?? {mode: 'daily', time: '02:00'} : undefined};
      }
      const key = section === 'condition' ? 'conditions' : 'actions';
      if (current[key].some(step => step.type === id)) return current;
      if (1 + current.conditions.length + current.actions.length >= catalog.maxSteps) { setNotice({tone: 'error', text: `A workflow can have at most ${catalog.maxSteps} steps.`}); return current; }
      return {...current, [key]: [...current[key], {type: id}]};
    });
  };
  const remove = (section: Section, index: number) => change(current => section === 'trigger' ? {...current, trigger: null, schedule: undefined}
    : section === 'condition' ? {...current, conditions: current.conditions.filter((_, i) => i !== index)} : {...current, actions: current.actions.filter((_, i) => i !== index)});
  const move = (section: 'condition' | 'action', index: number, by: -1 | 1) => change(current => {
    const key = section === 'condition' ? 'conditions' : 'actions';
    const list = [...current[key]]; const to = index + by;
    if (to < 0 || to >= list.length) return current;
    [list[index], list[to]] = [list[to], list[index]];
    return {...current, [key]: list};
  });

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault(); setDropping(false);
    const [section, id] = event.dataTransfer.getData('text/plain').split(':');
    if (section === 'trigger' || section === 'condition' || section === 'action') add(section, id);
  };

  /** Save sends the whole definition; the service validates it and answers with the stored workflow. */
  async function save(): Promise<Saved | null> {
    setBusy('save'); setNotice(null);
    try {
      const body = {name, description, definition: def};
      const out = await call<{workflow: Saved}>(saved ? `/automation-workflows/${saved.id}` : '/automation-workflows', {method: saved ? 'PUT' : 'POST', body});
      setSaved(out.workflow); setDirty(false); await loadMine();
      setNotice({tone: 'ok', text: 'Draft saved.'});
      return out.workflow;
    } catch (error) { setNotice({tone: 'error', text: error instanceof Error ? error.message : 'Could not save the workflow.'}); return null; }
    finally { setBusy(''); }
  }
  async function test() {
    const current = dirty || !saved ? await save() : saved;
    if (!current) return;
    setBusy('test');
    try {
      const out = await call<TestResult & {permissions: string[]}>(`/automation-workflows/${current.id}/test`, {method: 'POST', body: {}});
      setResult(out); setSaved({...current, tested: true});
      setNotice({tone: 'ok', text: out.message});
    } catch (error) { setNotice({tone: 'error', text: error instanceof Error ? error.message : 'The test could not be completed.'}); }
    finally { setBusy(''); }
  }
  async function activate() {
    if (!saved) return;
    setBusy('activate');
    try {
      const out = await call<{workflow?: Saved; message: string; authorizationRequired?: boolean}>(`/automation-workflows/${saved.id}/activate`, {method: 'POST', body: {acknowledgedPermissions: accepted}});
      // Sensitive workflows are not switched on here: the service answers that an authorization is waiting in Approvals.
      if (out.authorizationRequired || !out.workflow) setAwaitingApproval(true);
      else { setSaved(out.workflow); await loadMine(); }
      setNotice({tone: 'ok', text: out.message});
    } catch (error) { setNotice({tone: 'error', text: error instanceof Error ? error.message : 'Could not activate the workflow.'}); }
    finally { setBusy(''); }
  }
  async function pause() {
    if (!saved) return;
    setBusy('pause');
    try {
      const out = await call<{workflow: Saved; message: string}>(`/automation-workflows/${saved.id}/pause`, {method: 'POST', body: {confirm: true}});
      setSaved(out.workflow); await loadMine(); setNotice({tone: 'ok', text: out.message});
    } catch (error) { setNotice({tone: 'error', text: error instanceof Error ? error.message : 'Could not pause the workflow.'}); }
    finally { setBusy(''); }
  }

  if (loadError) return <div role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm text-rose-100">{loadError} <button type="button" onClick={() => window.location.reload()} className="ml-2 font-semibold underline">Try again</button></div>;
  if (!catalog) return <p className="grid place-items-center py-16 text-sm text-slate-400">Loading the Workflow Builder…</p>;

  const status = saved?.status ?? null;
  const locked = status === 'ACTIVE';
  const valid = Boolean(name.trim() && def.trigger && def.actions.length);
  const needsApproval = def.actions.some(step => byId.action.get(step.type)?.sensitive);
  const allAccepted = permissions.every(id => accepted.includes(id));
  const tested = Boolean(saved?.tested && !dirty);
  const steps = [
    {label: 'Name & trigger', done: Boolean(name.trim() && def.trigger)},
    {label: 'Conditions & actions', done: def.actions.length > 0},
    {label: 'Test', done: tested},
    {label: 'Review permissions', done: tested && allAccepted},
    {label: 'Activate', done: status === 'ACTIVE'},
  ];
  const match = (item: Item) => !search.trim() || `${item.label} ${item.hint}`.toLowerCase().includes(search.trim().toLowerCase());

  const Palette = ({section, items, title}: {section: Section; items: Item[]; title: string}) => {
    const shown = items.filter(match);
    if (!shown.length) return null;
    return (
      <div>
        <h3 className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{title}</h3>
        <ul className="space-y-1">
          {shown.map(item => {
            const Icon = ICON[section === 'trigger' ? item.icon ?? '' : item.id] ?? Zap;
            return (
              <li key={item.id}>
                <button type="button" draggable disabled={locked} title={item.hint}
                  onDragStart={event => { event.dataTransfer.setData('text/plain', `${section}:${item.id}`); event.dataTransfer.effectAllowed = 'copy'; }}
                  onClick={() => add(section, item.id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2 py-1.5 text-left text-xs hover:border-violet-400/60 hover:bg-white/5 disabled:opacity-50">
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border ${SECTION_TONE[section]}`}><Icon aria-hidden="true" className="h-3.5 w-3.5" /></span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{item.label}</span>
                  <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const Node = ({section, step, index, count}: {section: Section; step: Step; index: number; count: number}) => {
    const item = byId[section].get(step.type);
    const Icon = ICON[section === 'trigger' ? item?.icon ?? '' : step.type] ?? Zap;
    const label = section === 'trigger' ? 'Trigger' : section === 'condition' ? 'Condition' : 'Action';
    return (
      <div className={`flex items-center gap-3 rounded-xl border bg-[#0a2036] px-3 py-2 ${SECTION_TONE[section].split(' ')[0]}`}>
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border ${SECTION_TONE[section]}`}><Icon aria-hidden="true" className="h-[18px] w-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}{item?.sensitive ? ' · sensitive' : ''}</p>
          <p className="truncate text-sm font-semibold">{item?.label ?? step.type}</p>
          <p className="truncate text-xs text-slate-400">{item?.hint}</p>
        </div>
        {!locked ? (
          <div className="flex shrink-0 items-center gap-0.5">
            {section !== 'trigger' ? <>
              <button type="button" aria-label={`Move ${item?.label} up`} disabled={index === 0} onClick={() => move(section, index, -1)} className="rounded p-1 text-slate-400 hover:bg-white/10 disabled:opacity-30"><ArrowUp aria-hidden="true" className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label={`Move ${item?.label} down`} disabled={index === count - 1} onClick={() => move(section, index, 1)} className="rounded p-1 text-slate-400 hover:bg-white/10 disabled:opacity-30"><ArrowDown aria-hidden="true" className="h-3.5 w-3.5" /></button>
            </> : null}
            <button type="button" aria-label={`Remove ${item?.label}`} onClick={() => remove(section, index)} className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
          </div>
        ) : null}
      </div>
    );
  };
  const Link = () => <div aria-hidden="true" className="mx-auto h-4 w-px bg-violet-400/50" />;
  const Slot = ({text}: {text: string}) => <p className="rounded-xl border border-dashed border-white/20 px-3 py-3 text-center text-xs text-slate-400">{text}</p>;

  const triggerItem = def.trigger ? byId.trigger.get(def.trigger.type) : undefined;

  return (
    <div className="flex flex-col gap-2">
      {/* Top bar */}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-3">
        <label className="min-w-[200px] flex-1 text-xs text-slate-300">Workflow name
          <input id={`${baseId}-name`} className={field} value={name} maxLength={120} disabled={locked} placeholder="For example: Protect my phone if it is stolen" onChange={event => { setName(event.target.value); setDirty(true); setResult(null); }} />
        </label>
        <label className="min-w-[200px] flex-[2] text-xs text-slate-300">Description
          <input className={field} value={description} maxLength={300} disabled={locked} placeholder="What should this workflow do?" onChange={event => { setDescription(event.target.value); setDirty(true); setResult(null); }} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {status ? <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold uppercase ${status === 'ACTIVE' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-amber-400/40 bg-amber-500/10 text-amber-300'}`}>{status === 'ACTIVE' ? 'Active' : status === 'PAUSED' ? 'Paused' : 'Draft'}</span> : <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] font-bold uppercase text-slate-300">Not saved</span>}
          {dirty ? <span className="text-[11px] text-amber-300">Unsaved changes</span> : null}
          <button type="button" className={ghost} disabled={!valid || locked || Boolean(busy)} onClick={() => void save()}><Save aria-hidden="true" className="h-4 w-4" /> {busy === 'save' ? 'Saving…' : 'Save as draft'}</button>
          <button type="button" className={ghost} disabled={!valid || locked || Boolean(busy)} onClick={() => void test()}><FlaskConical aria-hidden="true" className="h-4 w-4" /> {busy === 'test' ? 'Testing…' : 'Test workflow'}</button>
          {locked
            ? <button type="button" className={ghost} disabled={Boolean(busy)} onClick={() => void pause()}>{busy === 'pause' ? 'Pausing…' : 'Pause'}</button>
            : <button type="button" className={primary} disabled={!tested || !allAccepted || Boolean(busy)} onClick={() => void activate()}><Play aria-hidden="true" className="h-4 w-4" /> {busy === 'activate' ? 'Working…' : needsApproval ? 'Request approval to activate' : 'Activate workflow'}</button>}
        </div>
      </div>

      {/* Journey */}
      <ol aria-label="Steps to activate" className="flex flex-wrap gap-1.5 text-[11px]">
        {steps.map((step, index) => (
          <li key={step.label} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${step.done ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-white/15 text-slate-400'}`}>
            {step.done ? <Check aria-hidden="true" className="h-3 w-3" /> : <span aria-hidden="true">{index + 1}</span>} {step.label}
          </li>
        ))}
      </ol>

      {awaitingApproval ? <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">Waiting for your approval: this workflow is not active yet. {onOpenApprovals ? <button type="button" onClick={onOpenApprovals} className="font-semibold underline">Open Approvals</button> : null}</p> : null}
      {notice ? <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-xs ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'}`}>{notice.text}</p> : null}

      <div className="grid gap-2 xl:grid-cols-[260px_minmax(0,1fr)_320px]">
        {/* Library */}
        <aside aria-label="Workflow library" className="space-y-3 rounded-xl border border-[#1b3b59] bg-[#07192d] p-3 xl:max-h-[640px] xl:overflow-y-auto">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-500" />
            <input className={`${field} pl-8`} type="search" aria-label="Search the library" placeholder="Search steps…" value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          <div>
            <h3 className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">My workflows</h3>
            <ul className="space-y-1">
              <li><button type="button" onClick={() => open(null)} className="flex w-full items-center gap-2 rounded-lg border border-dashed border-white/20 px-2 py-1.5 text-left text-xs font-semibold hover:bg-white/5"><Plus aria-hidden="true" className="h-3.5 w-3.5" /> New workflow</button></li>
              {mine.map(item => (
                <li key={item.id}><button type="button" onClick={() => open(item)} aria-current={saved?.id === item.id} className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs hover:bg-white/5 ${saved?.id === item.id ? 'border-violet-400/60 bg-white/5' : 'border-[#1b3b59]'}`}><span className="truncate font-semibold">{item.name}</span><span className="shrink-0 text-[10px] text-slate-400">{item.status === 'ACTIVE' ? 'Active' : item.status === 'PAUSED' ? 'Paused' : 'Draft'}</span></button></li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Templates</h3>
            <ul className="space-y-1">
              {catalog.templates.filter(item => match({id: item.id, label: item.name, hint: item.description})).map(item => (
                <li key={item.id}><button type="button" title={item.description} disabled={locked} onClick={() => apply(item)} className="flex w-full items-center gap-2 rounded-lg border border-[#1b3b59] bg-[#091f36] px-2 py-1.5 text-left text-xs font-semibold hover:border-violet-400/60 hover:bg-white/5 disabled:opacity-50"><GitBranch aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-violet-300" /> <span className="truncate">{item.name}</span></button></li>
              ))}
            </ul>
          </div>
          <Palette section="trigger" items={catalog.triggers} title="Triggers" />
          <Palette section="condition" items={catalog.conditions} title="Conditions" />
          <Palette section="action" items={catalog.actions} title="Actions" />
        </aside>

        {/* Canvas */}
        <section aria-label="Workflow canvas" onDragOver={event => { event.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={onDrop}
          className={`min-h-[420px] rounded-xl border bg-[#06121f] bg-[radial-gradient(circle,rgba(148,163,184,.12)_1px,transparent_1px)] [background-size:18px_18px] p-4 ${dropping ? 'border-violet-400' : 'border-[#1b3b59]'}`}>
          <div className="mx-auto max-w-md">
            {def.trigger ? <Node section="trigger" step={def.trigger} index={0} count={1} /> : <Slot text="1 · Choose a trigger: drag one here or click one in the library." />}
            <Link />
            {def.conditions.length ? def.conditions.map((step, index) => (
              <div key={step.type}><Node section="condition" step={step} index={index} count={def.conditions.length} /><Link /></div>
            )) : <><Slot text="Optional · Add conditions that must be true before the actions run." /><Link /></>}
            {def.actions.length ? def.actions.map((step, index) => (
              <div key={step.type}><Node section="action" step={step} index={index} count={def.actions.length} />{index < def.actions.length - 1 ? <Link /> : null}</div>
            )) : <Slot text="2 · Add the actions to take." />}
            <p className="mt-4 text-center text-[11px] text-slate-500">{1 + def.conditions.length + def.actions.length} of {catalog.maxSteps} steps · Result is recorded in your execution history</p>
          </div>
        </section>

        {/* Properties */}
        <aside aria-label="Workflow properties" className="space-y-3 rounded-xl border border-[#1b3b59] bg-[#07192d] p-3 xl:max-h-[640px] xl:overflow-y-auto">
          <h3 className="text-sm font-bold">Properties</h3>

          {def.trigger && triggerItem ? (
            <div className="space-y-2">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Trigger settings</h4>
              <TriggerConfig item={triggerItem} trigger={def.trigger} schedule={def.schedule} devices={devices} devicesError={devicesError} disabled={locked}
                onTrigger={next => change(current => ({...current, trigger: next}))} onSchedule={next => change(current => ({...current, schedule: next}))} />
            </div>
          ) : null}

          <div className="space-y-1">
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Notification preferences</h4>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={locked} checked={def.notifications?.email !== false} onChange={event => change(current => ({...current, notifications: {email: event.target.checked, push: current.notifications?.push !== false}}))} /> Email me</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={locked} checked={def.notifications?.push !== false} onChange={event => change(current => ({...current, notifications: {email: current.notifications?.email !== false, push: event.target.checked}}))} /> Push notification</label>
          </div>

          <div className="space-y-1.5">
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Review permissions</h4>
            {permissions.length ? (
              <>
                <p className="text-xs text-slate-300">This workflow will be allowed to:</p>
                <ul className="space-y-1">
                  {permissions.map(id => (
                    <li key={id}><label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" disabled={locked || !tested} checked={locked || accepted.includes(id)} onChange={event => setAccepted(current => event.target.checked ? [...current, id] : current.filter(item => item !== id))} /> {permissionLabel(id)}</label></li>
                  ))}
                </ul>
                {!tested && !locked ? <p className="text-[11px] text-slate-400">Test the workflow first, then accept each permission to activate.</p> : null}
              </>
            ) : <p className="text-xs text-slate-400">Add an action to see the permissions it needs. You only ever automate your own devices and account.</p>}
          </div>

          {result ? (
            <div className="space-y-1">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Test result</h4>
              <ol className="space-y-1 text-xs">{result.plan.map((line, index) => <li key={index} className="rounded border border-white/10 px-2 py-1">{line}</li>)}</ol>
              <p className="text-[11px] text-slate-400">Nothing was executed. This only checks the workflow.</p>
            </div>
          ) : null}

          {status === 'ACTIVE' ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-[11px] text-amber-100"><X aria-hidden="true" className="mr-1 inline h-3 w-3" />Active workflows record your consent. They run when their trigger events are delivered; none has run yet. Pause to edit.</p> : null}
        </aside>
      </div>
    </div>
  );
}

'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import {CalendarClock, Check, CircleX, Clock, Hourglass, Minus, Plus, Search, Workflow as WorkflowIcon, X} from 'lucide-react';
import {AutomationRowMenu, Modal, PopupMenu, call} from './AutomationRowMenu';
import type {AutomationRow, PopupItem, useAutomations} from './AutomationRowMenu';
import {formatWhen} from './automation-format';

type Catalog = {triggers: Array<{id: string; group?: string}>};
type WorkflowRow = {
  id: string; name: string; description: string; status: 'DRAFT' | 'ACTIVE' | 'PAUSED'; tested: boolean; updatedAt: string; activatedAt: string | null;
  definition: {trigger: {type: string} | null; schedule?: {mode: 'daily' | 'weekly'; time: string; weekday?: number}; actions: unknown[]};
  lastRun?: {status: string; errorMessage: string | null; at: string} | null;
};
type HistoryRow = {id: string; action: string; outcome: string; createdAt: string};
type Status = 'Active' | 'Paused' | 'Draft' | 'Failed' | 'Pending';
type Tone = 'green' | 'amber' | 'red' | 'slate';
type Entry = {
  key: string; source: 'automation' | 'workflow'; name: string; detail: string; category: string; status: Status; sortAt: number;
  lastAt: string | null; result: {label: string; tone: Tone; icon: 'ok' | 'wait' | 'fail' | 'none'}; next: Date | null; automation?: AutomationRow; workflow?: WorkflowRow;
};
type Dialog = {kind: 'pause' | 'resume' | 'archive'; workflow: WorkflowRow} | {kind: 'history'; workflow: WorkflowRow; rows: HistoryRow[] | null; error: string};

const FILTERS: Array<{key: 'All' | Status; label: string}> = [
  {key: 'All', label: 'All'}, {key: 'Active', label: 'Active'}, {key: 'Paused', label: 'Paused'}, {key: 'Draft', label: 'Drafts'}, {key: 'Failed', label: 'Failed'}, {key: 'Pending', label: 'Pending'},
];
const AUTOMATION_CATEGORY: Record<AutomationRow['kind'], string> = {theft: 'Device Protection', sim: 'Security & Account', backup: 'Cloud Storage & Backup', recovery: 'Device Protection', login: 'Security & Account'};
const STATUS_STYLE: Record<Status, string> = {
  Active: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', Paused: 'border-slate-400/40 bg-slate-500/10 text-slate-300', Draft: 'border-sky-400/40 bg-sky-500/10 text-sky-300',
  Failed: 'border-rose-400/40 bg-rose-500/10 text-rose-300', Pending: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
};
const TONE: Record<Tone, string> = {green: 'text-emerald-300', amber: 'text-amber-300', red: 'text-rose-300', slate: 'text-slate-400'};
const stamp = (value: string | Date | null) => formatWhen(value);

function nextRun(workflow: WorkflowRow): Date | null {
  const schedule = workflow.definition.schedule;
  if (workflow.status !== 'ACTIVE' || workflow.definition.trigger?.type !== 'SCHEDULE' || !schedule) return null;
  const [hours, minutes] = schedule.time.split(':').map(Number);
  const now = new Date(); const next = new Date(now); next.setHours(hours, minutes, 0, 0);
  if (schedule.mode === 'daily') { if (next <= now) next.setDate(next.getDate() + 1); }
  else { next.setDate(next.getDate() + (((schedule.weekday ?? 1) - next.getDay() + 7) % 7)); if (next <= now) next.setDate(next.getDate() + 7); }
  return next;
}

/** A run counts as executed only when the service reports it as executed (its handler confirmed it). Queued or running is shown as waiting. */
function fromAutomation(row: AutomationRow): Entry {
  const status: Status = row.status === 'Disabled' ? 'Paused' : row.status === 'Failed' ? 'Failed' : row.status === 'Pending' || row.status === 'Running' || row.pendingApproval ? 'Pending' : 'Active';
  const result: Entry['result'] = row.status === 'Executed' ? {label: 'Executed · confirmed by handler', tone: 'green', icon: 'ok'}
    : row.status === 'Pending' || row.status === 'Running' ? {label: 'Queued · not executed yet', tone: 'amber', icon: 'wait'}
    : row.status === 'Failed' ? {label: row.lastError ? `Failed · ${row.lastError}` : 'Failed', tone: 'red', icon: 'fail'}
    : row.status === 'Cancelled' ? {label: 'Cancelled', tone: 'slate', icon: 'none'}
    : row.pendingApproval ? {label: 'Change awaiting approval', tone: 'amber', icon: 'wait'} : {label: 'No runs yet', tone: 'slate', icon: 'none'};
  return {key: `a:${row.id}`, source: 'automation', name: row.title, detail: row.detail, category: AUTOMATION_CATEGORY[row.kind], status, sortAt: row.lastRunAt ? Date.parse(row.lastRunAt) : 0, lastAt: row.lastRunAt, result, next: null, automation: row};
}
/** Same rule as for automations: executed only when confirmed; queued, running or awaiting approval is shown as waiting. */
function workflowResult(run: WorkflowRow['lastRun']): Entry['result'] {
  if (!run) return {label: 'Never run', tone: 'slate', icon: 'none'};
  if (run.status === 'EXECUTED') return {label: 'Executed · confirmed by handler', tone: 'green', icon: 'ok'};
  if (run.status === 'FAILED') return {label: run.errorMessage ? `Failed · ${run.errorMessage}` : 'Failed', tone: 'red', icon: 'fail'};
  if (run.status === 'AWAITING_APPROVAL') return {label: 'Awaiting your approval', tone: 'amber', icon: 'wait'};
  if (run.status === 'PENDING' || run.status === 'RUNNING') return {label: 'Queued · not executed yet', tone: 'amber', icon: 'wait'};
  return {label: run.status === 'REJECTED' ? 'Rejected' : run.status === 'EXPIRED' ? 'Approval expired' : 'Cancelled', tone: 'slate', icon: 'none'};
}
function fromWorkflow(workflow: WorkflowRow, groups: Map<string, string>): Entry {
  const status: Status = workflow.status === 'ACTIVE' ? 'Active' : workflow.status === 'PAUSED' ? 'Paused' : 'Draft';
  const group = groups.get(workflow.definition.trigger?.type ?? '');
  return {
    key: `w:${workflow.id}`, source: 'workflow', name: workflow.name, detail: workflow.description || `${workflow.definition.actions.length} action(s)`, category: group || 'Custom workflow', status,
    sortAt: Date.parse(workflow.updatedAt) || 0, lastAt: workflow.lastRun?.at ?? null, result: workflowResult(workflow.lastRun), next: nextRun(workflow), workflow,
  };
}

/** My automations: every personal automation and workflow in one list, with filters, search and the ⋮ menu. History is never removed by pausing. */
export function MyAutomations({recent, onEditWorkflow, onCreate}: {recent: ReturnType<typeof useAutomations>; onEditWorkflow: (id: string) => void; onCreate: () => void}): React.JSX.Element {
  const [workflows, setWorkflows] = useState<WorkflowRow[] | null>(null);
  const [groups, setGroups] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'All' | Status>('All');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [notice, setNotice] = useState<{tone: 'ok' | 'error'; text: string} | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, catalog] = await Promise.all([call<{workflows: WorkflowRow[]}>('/automation-workflows'), call<Catalog>('/automation-workflows/catalog')]);
      setWorkflows(list.workflows); setGroups(new Map(catalog.triggers.map(item => [item.id, item.group ?? ''])));
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Your workflows are unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const entries = useMemo(() => {
    const list = [...(recent.rows ?? []).map(fromAutomation), ...(workflows ?? []).map(item => fromWorkflow(item, groups))];
    return list.sort((a, b) => b.sortAt - a.sortAt);
  }, [recent.rows, workflows, groups]);
  const counts = useMemo(() => {
    const out: Record<string, number> = {All: entries.length};
    for (const entry of entries) out[entry.status] = (out[entry.status] ?? 0) + 1;
    return out;
  }, [entries]);
  const shown = entries.filter(entry => (filter === 'All' || entry.status === filter) && (!query.trim() || `${entry.name} ${entry.category} ${entry.detail}`.toLowerCase().includes(query.trim().toLowerCase())));
  const loading = workflows === null && !error;
  const anyActiveWorkflow = (workflows ?? []).some(item => item.status === 'ACTIVE');

  const workflowItems = (workflow: WorkflowRow): PopupItem[] => [
    {id: 'history', label: 'Execution history', hint: 'Every change and test, with times.', available: true, heading: 'Inspect'},
    workflow.status === 'ACTIVE' ? {id: 'pause', label: 'Pause automation', hint: 'Stop future runs. History is kept.', available: true, heading: 'Operations'}
      : workflow.status === 'PAUSED' ? {id: 'resume', label: 'Enable automation', hint: 'Allow it to run again.', available: true, heading: 'Operations'}
      : {id: 'edit', label: 'Finish and activate', hint: 'Open it in the Workflow Builder.', available: true, heading: 'Operations'},
    {id: 'edit', label: 'Edit workflow', hint: workflow.status === 'ACTIVE' ? 'Pause it first to make changes.' : 'Open it in the Workflow Builder.', available: true, heading: 'Configuration'},
    {id: 'duplicate', label: 'Duplicate automation', hint: 'Start a draft copy of this setup.', available: true, heading: 'Configuration'},
    {id: 'archive', label: 'Archive automation', hint: 'Hide it. Its audit history is kept.', available: true, danger: true, heading: 'Management'},
  ].filter((item, index, all) => all.findIndex(other => other.id === item.id) === index);

  async function pick(workflow: WorkflowRow, id: string) {
    setNotice(null); setDialogError('');
    if (id === 'edit') return onEditWorkflow(workflow.id);
    if (id === 'duplicate') {
      try { const out = await call<{message: string}>(`/automation-workflows/${workflow.id}/duplicate`, {method: 'POST', body: {}}); setNotice({tone: 'ok', text: out.message}); await load(); }
      catch (cause) { setNotice({tone: 'error', text: cause instanceof Error ? cause.message : 'Could not duplicate the workflow.'}); }
      return;
    }
    if (id === 'history') {
      setDialog({kind: 'history', workflow, rows: null, error: ''});
      try { const out = await call<{history: HistoryRow[]}>(`/automation-workflows/${workflow.id}/history`); setDialog(current => current?.kind === 'history' ? {...current, rows: out.history} : current); }
      catch (cause) { setDialog(current => current?.kind === 'history' ? {...current, error: cause instanceof Error ? cause.message : 'History is unavailable.'} : current); }
      return;
    }
    if (id === 'pause' || id === 'resume' || id === 'archive') setDialog({kind: id, workflow});
  }
  async function confirmDialog() {
    if (!dialog || dialog.kind === 'history') return;
    setBusy(true); setDialogError('');
    try {
      const out = await call<{message: string}>(`/automation-workflows/${dialog.workflow.id}/${dialog.kind}`, {method: 'POST', body: {confirm: true}});
      setDialog(null); setNotice({tone: 'ok', text: out.message}); await load();
    } catch (cause) { setDialogError(cause instanceof Error ? cause.message : 'The action failed.'); }
    finally { setBusy(false); }
  }

  const copy = {
    pause: {title: 'Pause this automation?', body: 'It will not run again until you enable it. Its history is kept.', button: 'Pause'},
    resume: {title: 'Enable this automation?', body: 'It will be allowed to run again, using the permissions you accepted.', button: 'Enable'},
    archive: {title: 'Archive this automation?', body: 'It will be hidden from this list. Its audit history is kept.', button: 'Archive'},
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <input type="search" aria-label="Search my automations" placeholder="Search by name or category…" value={query} onChange={event => setQuery(event.target.value)}
            className="w-full rounded-lg border border-[#31516d] bg-[#04101e] py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-500" />
        </div>
        <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1">
          {FILTERS.map(item => (
            <button key={item.key} type="button" aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${filter === item.key ? 'border-violet-400 bg-violet-600 text-white' : 'border-[#31516d] text-slate-300 hover:bg-white/10'}`}>
              {item.label} <span className="opacity-70">{counts[item.key] ?? 0}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onCreate} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-500"><Plus aria-hidden="true" className="h-4 w-4" /> New workflow</button>
      </div>

      {notice ? <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-xs ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-500/10 text-rose-100' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'}`}>{notice.text}</p> : null}
      {error || recent.loadError ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">{error || recent.loadError} <button type="button" onClick={() => { void load(); void recent.reload(); }} className="ml-2 font-semibold underline">Try again</button></p> : null}
      {anyActiveWorkflow ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">Active workflows are armed with your consent, but none has executed yet: personal workflow execution is not connected. A run only counts as executed after its action handler confirms it.</p> : null}

      {loading ? <p className="py-12 text-center text-sm text-slate-400">Loading your automations…</p>
        : shown.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 px-4 py-10 text-center text-sm text-slate-300">
            {entries.length === 0 ? <><WorkflowIcon aria-hidden="true" className="mx-auto mb-2 h-7 w-7 text-violet-300" /><p>You have no automations yet.</p><button type="button" onClick={onCreate} className="mt-3 rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-violet-500">Create your first workflow</button></>
              : <p>No automations match this filter.</p>}
          </div>
        ) : (
          <ul className="grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
            {shown.map(entry => {
              const Icon = entry.result.icon === 'ok' ? Check : entry.result.icon === 'wait' ? Hourglass : entry.result.icon === 'fail' ? CircleX : Minus;
              return (
                <li key={entry.key} className="flex flex-col gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-3 shadow-[0_12px_35px_rgba(0,0,0,.16)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-300">{entry.category}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[entry.status]}`}>{entry.status}</span>
                    </div>
                    {entry.automation
                      ? <AutomationRowMenu row={entry.automation} onSelect={recent.select} />
                      : entry.workflow ? <PopupMenu title={entry.name} caption={`Workflow actions · ${entry.status}`} items={workflowItems(entry.workflow)} onPick={id => void pick(entry.workflow as WorkflowRow, id)} /> : null}
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold">{entry.name}</h3>
                    <p className="truncate text-xs text-slate-400">{entry.detail}</p>
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="flex items-center gap-1 text-slate-400"><Clock aria-hidden="true" className="h-3 w-3" /> Last execution</dt>
                    <dd className="text-slate-200">{entry.lastAt ? stamp(entry.lastAt) : 'Never'}</dd>
                    <dt className="text-slate-400">Last result</dt>
                    <dd className={`flex min-w-0 items-center gap-1 ${TONE[entry.result.tone]}`}><Icon aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="truncate" title={entry.result.label}>{entry.result.label}</span></dd>
                    <dt className="flex items-center gap-1 text-slate-400"><CalendarClock aria-hidden="true" className="h-3 w-3" /> Next scheduled</dt>
                    <dd className="text-slate-200">{entry.next ? stamp(entry.next) : '—'}</dd>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}

      {dialog && dialog.kind !== 'history' ? (
        <Modal title={copy[dialog.kind].title} onClose={() => setDialog(null)} footer={<>
          <button type="button" disabled={busy} onClick={() => setDialog(null)} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Keep as is</button>
          <button type="button" disabled={busy} onClick={() => void confirmDialog()} className={`rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60 ${dialog.kind === 'archive' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-violet-600 hover:bg-violet-500'}`}>{busy ? 'Working…' : copy[dialog.kind].button}</button>
        </>}>
          <p>{copy[dialog.kind].body} This applies to <strong>{dialog.workflow.name}</strong>.</p>
          {dialogError ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 p-2 text-xs text-rose-200">{dialogError}</p> : null}
          <p className="text-xs text-slate-400">Every attempt is written to the audit trail.</p>
        </Modal>
      ) : null}
      {dialog?.kind === 'history' ? (
        <Modal title={`History · ${dialog.workflow.name}`} onClose={() => setDialog(null)} footer={<button type="button" onClick={() => setDialog(null)} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10"><X aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />Close</button>}>
          {dialog.error ? <p role="alert" className="text-xs text-rose-300">{dialog.error}</p>
            : !dialog.rows ? <p className="text-xs text-slate-400">Loading…</p>
            : dialog.rows.length === 0 ? <p className="text-xs text-slate-400">No history yet.</p>
            : <ul className="space-y-1 text-xs">{dialog.rows.map(row => <li key={row.id} className="rounded border border-white/10 p-2"><strong>{row.action.replace('workflow.', '')}</strong> · {row.outcome}<br /><span className="text-slate-400">{stamp(row.createdAt)}</span></li>)}</ul>}
          <p className="text-xs text-slate-400">No execution has been recorded: history lists changes and tests only.</p>
        </Modal>
      ) : null}
    </div>
  );
}

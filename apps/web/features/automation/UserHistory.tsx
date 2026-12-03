'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {Check, ChevronLeft, ChevronRight, CircleX, Download, Hourglass, Minus, Search, X} from 'lucide-react';
import {Modal, call} from './AutomationRowMenu';
import {formatWhen} from './automation-format';
import type {DeviceOption} from './workflow-types';

type Section = 'executions' | 'security' | 'audit';
type Tab = {key: string; label: string; section: Section; status?: string; count?: 'executions' | 'successful' | 'failed' | 'pending' | 'cancelled'};
type Counts = {executions: number; successful: number; failed: number; pending: number; cancelled: number};
type Execution = {id: string; automation: string; category: string; deviceName: string | null; origin: string; attempts: number; status: 'Successful' | 'Failed' | 'Pending' | 'Cancelled'; errorMessage: string | null; startedAt: string; completedAt: string | null; handler: string | null; durationMs: number | null};
type AuditItem = {id: string; action: string; outcome: string; automation: string | null; category: string | null; by: string; at: string};
type Response = {section: Section; total: number; offset: number; pageSize: number; counts: Counts; facets: {handlers: string[]}; items: Array<Execution | AuditItem>};
type Stage = {key: string; label: string; state: 'done' | 'pending' | 'not_recorded' | 'failed' | 'stopped'; at: string | null; detail: string};
type StepRow = {position: number; actionType: string; status: 'PENDING' | 'COMPLETED' | 'FAILED'; errorMessage: string | null; attempts: number};
type Transition = {from: string | null; to: string; actor: string; at: string};
type Detail = {execution: Execution & {completed: boolean; stageNote?: string | null}; timeline: Stage[]; steps?: StepRow[]; transitions?: Transition[]; audit: Array<{id: string; action: string; outcome: string; by: string; at: string}>};

const TABS: Tab[] = [
  {key: 'all', label: 'Execution history', section: 'executions', count: 'executions'},
  {key: 'successful', label: 'Successful', section: 'executions', status: 'successful', count: 'successful'},
  {key: 'failed', label: 'Failed', section: 'executions', status: 'failed', count: 'failed'},
  {key: 'pending', label: 'Pending', section: 'executions', status: 'pending', count: 'pending'},
  {key: 'cancelled', label: 'Cancelled', section: 'executions', status: 'cancelled', count: 'cancelled'},
  {key: 'security', label: 'Security activity', section: 'security'},
  {key: 'audit', label: 'Audit records', section: 'audit'},
];
const CATEGORIES = ['Security & Account', 'Device Protection', 'Cloud Storage & Backup', 'Family & Alerts'];
const PILL: Record<string, string> = {
  Successful: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', Failed: 'border-rose-400/40 bg-rose-500/10 text-rose-300', Pending: 'border-amber-400/40 bg-amber-500/10 text-amber-300',
  Cancelled: 'border-slate-400/40 bg-slate-500/10 text-slate-300', SUCCESS: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', DENIED: 'border-rose-400/40 bg-rose-500/10 text-rose-300',
  FAILED: 'border-rose-400/40 bg-rose-500/10 text-rose-300', PENDING_APPROVAL: 'border-amber-400/40 bg-amber-500/10 text-amber-300', UNAVAILABLE: 'border-slate-400/40 bg-slate-500/10 text-slate-300',
};
const OUTCOME: Record<string, string> = {SUCCESS: 'Success', DENIED: 'Refused', FAILED: 'Failed', PENDING_APPROVAL: 'Awaiting approval', UNAVAILABLE: 'Not available'};
const field = 'rounded-lg border border-[#31516d] bg-[#04101e] px-2.5 py-1.5 text-sm text-slate-100 placeholder:text-slate-500';
const when = (value: string | null) => formatWhen(value, {seconds: true});
const duration = (ms: number | null) => (ms === null ? '—' : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`);
const eventName = (action: string) => action.replace(/^authorization\./, 'authorization ').replace(/^workflow\./, 'workflow ').replace(/[-_.]/g, ' ');
const isExecution = (item: Execution | AuditItem): item is Execution => 'startedAt' in item;

const STAGE_ICON = {done: Check, pending: Hourglass, not_recorded: Minus, failed: CircleX, stopped: X} as const;
const STAGE_TONE = {
  done: 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300', pending: 'border-amber-400/50 text-amber-300', not_recorded: 'border-white/20 text-slate-500',
  failed: 'border-rose-400/60 bg-rose-500/15 text-rose-300', stopped: 'border-slate-400/50 text-slate-300',
} as const;
const STAGE_NOTE = {done: '', pending: 'Not reached yet', not_recorded: 'Not recorded', failed: 'Failed', stopped: 'Stopped'} as const;

/**
 * History: what your automations have really done. Everything comes from recorded runs and the append-only audit trail.
 * An execution is Successful only when its action handler confirmed it. Requested, accepted, delivered, confirmed and completed are separate stages.
 */
export function UserHistory(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>(TABS[0]);
  const [filters, setFilters] = useState({from: '', to: '', q: '', deviceId: '', category: '', handler: ''});
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Response | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<{id: string; data: Detail | null; error: string} | null>(null);
  const requestId = useRef(0);

  useEffect(() => { const timer = setTimeout(() => { setFilters(current => ({...current, q: query.trim()})); setOffset(0); }, 300); return () => clearTimeout(timer); }, [query]);
  useEffect(() => { call<{devices: DeviceOption[]}>('/automation-workflows/devices').then(out => setDevices(out.devices)).catch(() => setDevices([])); }, []);

  const search = useCallback((current: Tab, active: typeof filters, start: number) => {
    const params = new URLSearchParams({section: current.section, offset: String(start)});
    if (current.status) params.set('status', current.status);
    for (const [key, value] of Object.entries(active)) if (value) params.set(key, value);
    const id = ++requestId.current;
    setLoading(true);
    call<Response>(`/automation-history?${params}`)
      .then(out => { if (id === requestId.current) { setData(out); setCounts(out.counts); setError(''); } })
      .catch(cause => { if (id === requestId.current) setError(cause instanceof Error ? cause.message : 'History is unavailable.'); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, []);
  useEffect(() => { search(tab, filters, offset); }, [tab, filters, offset, search]);

  function open(execution: Execution) {
    setDetail({id: execution.id, data: null, error: ''});
    call<Detail>(`/automation-history/executions/${execution.id}`)
      .then(out => setDetail(current => (current?.id === execution.id ? {...current, data: out} : current)))
      .catch(cause => setDetail(current => (current?.id === execution.id ? {...current, error: cause instanceof Error ? cause.message : 'Details are unavailable.'} : current)));
  }
  const change = (patch: Partial<typeof filters>) => { setFilters(current => ({...current, ...patch})); setOffset(0); };
  const filtered = Object.values(filters).some(Boolean);
  const pick = (next: Tab) => { setTab(next); setOffset(0); };
  const first = data && data.total ? data.offset + 1 : 0;
  const last = data ? Math.min(data.total, data.offset + data.items.length) : 0;

  function exportCsv() {
    if (!data) return;
    const cell = (value: unknown) => { const text = String(value ?? ''); return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };
    const rows = data.items.map(item => (isExecution(item)
      ? [item.id, item.automation, item.category, item.deviceName ?? '', item.status, item.startedAt, item.completedAt ?? '', item.errorMessage ?? '']
      : [item.id, item.action, item.automation ?? '', item.category ?? '', item.outcome, item.at, item.by, '']));
    const blob = new Blob([[['id', 'name', 'category', 'device', 'status', 'started', 'completed', 'error'], ...rows].map(row => row.map(cell).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `automation-${tab.key}.csv`; link.click(); URL.revokeObjectURL(link.href);
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div role="tablist" aria-label="History sections" className="flex flex-wrap gap-1.5">
        {TABS.map(item => (
          <button key={item.key} type="button" role="tab" aria-selected={tab.key === item.key} onClick={() => pick(item)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${tab.key === item.key ? 'border-violet-400 bg-violet-600 text-white' : 'border-[#31516d] text-slate-300 hover:bg-white/10'}`}>
            {item.label}{item.count && counts ? <span className="ml-1.5 opacity-70">{counts[item.count]}</span> : null}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[#1b3b59] bg-[#07192d] p-2.5">
        <label className="text-[11px] text-slate-400">From<input type="date" className={`${field} mt-0.5 block`} value={filters.from} max={filters.to || undefined} onChange={event => change({from: event.target.value})} /></label>
        <label className="text-[11px] text-slate-400">To<input type="date" className={`${field} mt-0.5 block`} value={filters.to} min={filters.from || undefined} onChange={event => change({to: event.target.value})} /></label>
        <label className="relative min-w-[180px] flex-1 text-[11px] text-slate-400">Automation name
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-[26px] h-4 w-4 text-slate-500" />
          <input type="search" className={`${field} mt-0.5 block w-full pl-8`} value={query} placeholder="Search…" onChange={event => setQuery(event.target.value)} />
        </label>
        {tab.section === 'executions' ? (
          <>
            <label className="text-[11px] text-slate-400">Device<select className={`${field} mt-0.5 block`} value={filters.deviceId} onChange={event => change({deviceId: event.target.value})}><option value="">All devices</option>{devices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-[11px] text-slate-400">Action type<select className={`${field} mt-0.5 block`} value={filters.handler} onChange={event => change({handler: event.target.value})}><option value="">Any action</option>{(data?.facets.handlers ?? []).map(item => <option key={item} value={item}>{item.replace(/_/g, ' ').toLowerCase()}</option>)}</select></label>
          </>
        ) : null}
        <label className="text-[11px] text-slate-400">Category<select className={`${field} mt-0.5 block`} value={filters.category} onChange={event => change({category: event.target.value})}><option value="">All categories</option>{CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
        {filtered ? <button type="button" onClick={() => { setFilters({from: '', to: '', q: '', deviceId: '', category: '', handler: ''}); setQuery(''); setOffset(0); }} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Clear filters</button> : null}
        <button type="button" disabled={!data?.items.length} onClick={exportCsv} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10 disabled:opacity-50"><Download aria-hidden="true" className="h-4 w-4" /> Export page</button>
      </div>

      {error ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">{error} <button type="button" onClick={() => search(tab, filters, offset)} className="ml-2 font-semibold underline">Try again</button></p> : null}

      <div className="overflow-hidden rounded-xl border border-[#1b3b59] bg-[#07192d]" aria-busy={loading}>
        {!data && !error ? <p className="py-12 text-center text-sm text-slate-400">Loading history…</p> : data && data.items.length === 0 ? (
          <p className="px-4 py-12 text-center text-sm text-slate-300">{filtered ? 'Nothing matches these filters.' : tab.section === 'executions' ? 'No executions have been recorded yet. Runs appear here as your automations execute.' : 'No records yet.'}</p>
        ) : data ? (
          <div className="overflow-x-auto">
            <table className={`w-full min-w-[720px] text-left text-sm ${loading ? 'opacity-60' : ''}`}>
              <thead className="border-b border-[#1b3b59] text-[11px] uppercase tracking-wide text-slate-400">
                {tab.section === 'executions'
                  ? <tr><th className="px-3 py-2">Status</th><th className="px-3 py-2">Automation</th><th className="px-3 py-2">Device</th><th className="px-3 py-2">Started</th><th className="px-3 py-2">Duration</th><th className="px-3 py-2" /></tr>
                  : <tr><th className="px-3 py-2">Time</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Automation</th><th className="px-3 py-2">Initiated by</th><th className="px-3 py-2">Outcome</th></tr>}
              </thead>
              <tbody className="divide-y divide-white/5">
                {data.items.map(item => isExecution(item) ? (
                  <tr key={item.id} className="hover:bg-white/5">
                    <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL[item.status]}`}>{item.status}</span></td>
                    <td className="px-3 py-2"><p className="font-semibold">{item.automation}</p><p className="text-xs text-slate-400">{item.category}{item.errorMessage ? ` · ${item.errorMessage}` : ''}</p></td>
                    <td className="px-3 py-2 text-slate-300">{item.deviceName ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-300">{when(item.startedAt)}</td>
                    <td className="px-3 py-2 text-slate-300">{duration(item.durationMs)}</td>
                    <td className="px-3 py-2 text-right"><button type="button" onClick={() => open(item)} aria-label={`Details for ${item.automation}, ${item.status}`} className="text-xs font-semibold text-sky-300 hover:text-sky-200">Details →</button></td>
                  </tr>
                ) : (
                  <tr key={item.id} className="hover:bg-white/5">
                    <td className="px-3 py-2 text-slate-300">{when(item.at)}</td>
                    <td className="px-3 py-2 font-semibold capitalize">{eventName(item.action)}</td>
                    <td className="px-3 py-2 text-slate-300">{item.automation ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-300">{item.by}</td>
                    <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PILL[item.outcome] ?? PILL.UNAVAILABLE}`}>{OUTCOME[item.outcome] ?? item.outcome}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {data && data.total > 0 ? (
          <div className="flex items-center justify-between gap-2 border-t border-[#1b3b59] px-3 py-2 text-xs text-slate-300">
            <span>Showing {first}–{last} of {data.total}</span>
            <span className="flex items-center gap-1">
              <button type="button" aria-label="Previous page" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - data.pageSize))} className="rounded border border-[#31516d] p-1 hover:bg-white/10 disabled:opacity-40"><ChevronLeft aria-hidden="true" className="h-4 w-4" /></button>
              <button type="button" aria-label="Next page" disabled={last >= data.total || loading} onClick={() => setOffset(offset + data.pageSize)} className="rounded border border-[#31516d] p-1 hover:bg-white/10 disabled:opacity-40"><ChevronRight aria-hidden="true" className="h-4 w-4" /></button>
            </span>
          </div>
        ) : null}
      </div>
      <p className="text-[11px] text-slate-500">Times are in your local time zone. Audit records are append-only: they cannot be edited or deleted.</p>

      {detail ? (
        <Modal title={`Execution details — ${detail.data?.execution.automation ?? 'Loading'}`} onClose={() => setDetail(null)} footer={<button type="button" onClick={() => setDetail(null)} className="rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Close</button>}>
          {detail.error ? <p role="alert" className="text-xs text-rose-300">{detail.error}</p> : !detail.data ? <p className="text-xs text-slate-400">Loading…</p> : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PILL[detail.data.execution.status === 'Successful' ? 'Successful' : detail.data.execution.status]}`}>{detail.data.execution.status === 'Successful' ? 'Completed' : detail.data.execution.status}</span>
                <span className="text-xs text-slate-400">{detail.data.execution.category}{detail.data.execution.deviceName ? ` · ${detail.data.execution.deviceName}` : ''} · Execution ID {detail.data.execution.id.slice(0, 8)}</span>
              </div>
              {detail.data.execution.status === 'Failed' ? (
                <div className="space-y-1 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-100">
                  <p className="flex items-center gap-1.5 text-sm font-bold"><CircleX aria-hidden="true" className="h-4 w-4" /> Failed</p>
                  <p><strong>Reason:</strong> {detail.data.execution.errorMessage ?? 'The service did not give a reason.'}</p>
                  <p><strong>Recovery options:</strong> open this automation’s ⋮ menu in Automations and choose “Retry execution”, or “Escalate to administrator” if it keeps failing.</p>
                  <p><strong>Retry eligibility:</strong> a failed run can be retried once you confirm. Sensitive actions are never retried automatically; each retry is checked for authorization and recorded.</p>
                  <p>Need help? <a href="/support" className="font-semibold underline">Contact support</a>.</p>
                </div>
              ) : null}
              {detail.data.execution.stageNote ? <p className="rounded-lg border border-sky-400/30 bg-sky-500/10 p-2 text-xs text-sky-100">{detail.data.execution.stageNote}</p> : null}
              {!detail.data.execution.completed ? <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100">This execution is not shown as completed. A request being queued or accepted is not a result: it is completed only after its action handler confirms it.</p> : null}
              <ol className="space-y-0">
                {detail.data.timeline.map((stage, index, all) => {
                  const Icon = STAGE_ICON[stage.state];
                  return (
                    <li key={stage.key} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${STAGE_TONE[stage.state]}`}><Icon aria-hidden="true" className="h-3 w-3" /></span>
                        {index < all.length - 1 ? <span aria-hidden="true" className="my-0.5 w-px flex-1 bg-white/15" /> : null}
                      </div>
                      <div className="pb-3">
                        <p className="text-sm font-bold"><span className="mr-1.5 text-slate-500">{index + 1}</span>{stage.label}{STAGE_NOTE[stage.state] ? <span className={`ml-2 text-[11px] font-semibold ${stage.state === 'failed' ? 'text-rose-300' : 'text-slate-400'}`}>{STAGE_NOTE[stage.state]}</span> : null}</p>
                        <p className="text-xs text-slate-300">{stage.detail}</p>
                        {stage.at ? <p className="text-[11px] text-slate-500">{when(stage.at)}</p> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {detail.data.steps?.length ? (
                <div>
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Steps</h3>
                  <ul className="mt-1 space-y-1 text-xs">{detail.data.steps.map(step => <li key={step.position} className="rounded border border-white/10 p-2"><strong>{step.position + 1}. {eventName(step.actionType)}</strong> · {step.status === 'COMPLETED' ? 'Confirmed' : step.status === 'FAILED' ? 'Failed' : 'Not done'}{step.errorMessage ? ` · ${step.errorMessage}` : ''}{step.attempts > 1 ? ` · ${step.attempts} attempts` : ''}</li>)}</ul>
                </div>
              ) : null}
              {detail.data.transitions?.length ? (
                <div>
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">State changes</h3>
                  <ol className="mt-1 space-y-0.5 border-l border-white/10 pl-3 text-xs">{detail.data.transitions.map((item, index) => <li key={index}><strong>{item.from ? `${item.from.toLowerCase().replace('_', ' ')} → ` : ''}{item.to.toLowerCase().replace('_', ' ')}</strong> <span className="text-slate-400">· {item.actor.startsWith('user:') ? 'you' : 'engine'} · {when(item.at)}</span></li>)}</ol>
                </div>
              ) : null}
              {detail.data.audit.length ? (
                <div>
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Audit records</h3>
                  <ul className="mt-1 space-y-1 text-xs">{detail.data.audit.map(row => <li key={row.id} className="rounded border border-white/10 p-2"><strong className="capitalize">{eventName(row.action)}</strong> · {OUTCOME[row.outcome] ?? row.outcome}<br /><span className="text-slate-400">{row.by} · {when(row.at)}</span></li>)}</ul>
                </div>
              ) : null}
            </>
          )}
        </Modal>
      ) : null}
    </div>
  );
}

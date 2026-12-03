'use client';

import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import type {KeyboardEvent} from 'react';
import {EllipsisVertical, ShieldAlert, X} from 'lucide-react';
import {containDialogFocus} from '@/lib/dialog-focus';
import {GROUP_LABEL, buildMenu} from './automation-menu-data';
import type {AutomationStatus, MenuAction} from './automation-menu-data';

type Kind = 'theft' | 'sim' | 'backup' | 'login' | 'recovery';
export type AutomationRow = {
  id: string; kind: Kind; title: string; detail: string; state: string; status: AutomationStatus;
  settings: {notifyEmail?: boolean; notifyPush?: boolean}; escalated: boolean; pendingApproval: boolean; lastRunAt: string | null; lastError: string | null;
};
type RunRow = {id: string; status: string; origin: string; attempts: number; errorMessage: string | null; createdAt: string; completedAt: string | null};
type AuditRow = {id: string; actorRole: string | null; action: string; outcome: string; approvalId: string | null; createdAt: string};
type ApprovalRow = {id: string; action: string; status: string; createdAt: string; decidedAt: string | null; decisionNote: string | null};
type Detail = {automation: AutomationRow; runs: RunRow[]; audit: AuditRow[]; approvals: ApprovalRow[]};
type Starter = {kind: Kind; title: string; detail: string};
type Pending = {row: AutomationRow; action: MenuAction};
type Notice = {tone: 'ok' | 'wait' | 'error'; text: string};

/** Every request goes to the service; nothing on screen changes until the service confirms it. */
export async function call<T>(path: string, init?: {method: string; body: unknown}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: init?.method ?? 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: init ? {'Content-Type': 'application/json'} : undefined,
    body: init ? JSON.stringify(init.body) : undefined,
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`);
    throw new Error('Sign in to continue.');
  }
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'The request could not be completed. Please retry.');
  return body as T;
}

/** Automations, their actions and the dialogs, all backed by the service: each action is sent, the service answers, then the list is reloaded. */
export function useAutomations() {
  const [rows, setRows] = useState<AutomationRow[] | null>(null);
  const [starters, setStarters] = useState<Starter[]>([]);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<{row: AutomationRow; action: MenuAction; detail: Detail | null; error: string} | null>(null);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await call<{automations: AutomationRow[]; kinds: Starter[]}>('/automations');
      setRows(body.automations); setStarters(body.kinds); setLoadError('');
    } catch (error) { setLoadError(error instanceof Error ? error.message : 'Automations are unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const select = useCallback((row: AutomationRow, action: MenuAction) => {
    if (!action.available) return;
    setNotice(null); setFormError('');
    if (action.mode === 'view') {
      setView({row, action, detail: null, error: ''});
      call<Detail>(`/automations/${encodeURIComponent(row.id)}`)
        .then(detail => setView(current => current && current.row.id === row.id ? {...current, detail} : current))
        .catch(error => setView(current => current ? {...current, error: error instanceof Error ? error.message : 'Unavailable.'} : current));
    } else setConfirm({row, action});
  }, []);

  const apply = useCallback(async (fields: Record<string, unknown>) => {
    if (!confirm?.action.api) return;
    setBusy(true); setFormError('');
    try {
      const result = await call<{message: string; outcome: string}>(`/automations/${encodeURIComponent(confirm.row.id)}/actions`, {method: 'POST', body: {action: confirm.action.api, confirm: true, ...fields}});
      setNotice({tone: result.outcome === 'PENDING_APPROVAL' ? 'wait' : 'ok', text: result.message});
      setConfirm(null);
      await load();
    } catch (error) { setFormError(error instanceof Error ? error.message : 'The action failed.'); }
    finally { setBusy(false); }
  }, [confirm, load]);

  const create = useCallback(async (kind: Kind) => {
    setBusy(true); setNotice(null);
    try {
      const result = await call<{message: string}>('/automations', {method: 'POST', body: {kind}});
      setNotice({tone: 'ok', text: result.message}); await load();
    } catch (error) { setNotice({tone: 'error', text: error instanceof Error ? error.message : 'Could not add the automation.'}); }
    finally { setBusy(false); }
  }, [load]);

  return {rows, starters, loadError, view, confirm, busy, formError, notice, select, apply, create, reload: load,
    closeView: () => setView(null), closeConfirm: () => { setConfirm(null); setFormError(''); }, dismissNotice: () => setNotice(null)};
}

export type PopupItem = {id: string; label: string; hint: string; available: boolean; danger?: boolean; approval?: boolean; heading: string};

/** One ⋮ menu for any list row: fixed-position, kept on screen, keyboard accessible. Unavailable items are shown disabled, never faked. */
export function PopupMenu({title, caption, items, onPick}: {title: string; caption: string; items: PopupItem[]; onPick: (id: string) => void}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({top: 0, left: 0});
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) button.current?.focus();
  }, []);

  // Place the menu beside the button, flipped upward and clamped so it always stays on screen.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const anchor = button.current.getBoundingClientRect();
    const box = menu.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - box.width - 8, anchor.right - box.width));
    const below = anchor.bottom + 4;
    const top = below + box.height > window.innerHeight - 8 ? Math.max(8, anchor.top - box.height - 4) : below;
    setPos({top, left});
    menu.current.querySelector<HTMLElement>('[role="menuitem"]')?.focus({preventScroll: true});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    // Scrolling inside the menu itself (or focus moving within it) must not close it; only the page moving away does.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onPointer);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const index = entries.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (event.key === 'Tab') { close(false); return; }
    const next = event.key === 'ArrowDown' ? (index + 1) % entries.length
      : event.key === 'ArrowUp' ? (index - 1 + entries.length) % entries.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    entries[next]?.focus();
  };

  let lastGroup = '';
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Actions for ${title}`}
        onClick={() => setOpen(value => !value)}
        className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
      >
        <EllipsisVertical aria-hidden="true" className="h-4 w-4" />
      </button>
      {open ? (
        <div
          ref={menu}
          id={id}
          role="menu"
          aria-label={`${title} actions`}
          onKeyDown={onKeyDown}
          style={{position: 'fixed', top: pos.top, left: pos.left}}
          className="z-50 max-h-[min(70vh,520px)] w-[300px] overflow-y-auto rounded-xl border border-[#1b3b59] bg-[#0a2036] py-1.5 shadow-[0_18px_45px_rgba(0,0,0,.5)]"
        >
          <p className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{caption}</p>
          {items.map(item => {
            const heading = item.heading !== lastGroup;
            lastGroup = item.heading;
            return (
              <div key={item.id}>
                {heading ? <p className="mt-1 border-t border-white/5 px-3 pb-0.5 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{item.heading}</p> : null}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={!item.available}
                  onClick={() => { if (!item.available) return; close(false); onPick(item.id); }}
                  className={`flex w-full flex-col items-start px-3 py-1.5 text-left focus:outline-none ${item.available ? 'hover:bg-white/10 focus:bg-white/10' : 'cursor-not-allowed opacity-45'} ${item.danger ? 'text-rose-300' : 'text-slate-100'}`}
                >
                  <span className="text-[13px] font-semibold">{item.label}{item.approval && item.available ? <span className="ml-1.5 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-300">needs approval</span> : null}</span>
                  <span className="text-[11px] text-slate-400">{item.available ? item.hint : 'Not available yet'}</span>
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

export function AutomationRowMenu({row, onSelect}: {row: AutomationRow; onSelect: (row: AutomationRow, action: MenuAction) => void}): React.JSX.Element {
  const menu = buildMenu(row.kind, row.status);
  const items = menu.map(item => ({id: item.id, label: item.label, hint: item.hint, available: item.available, danger: item.danger, approval: item.approval, heading: item.group === 'specific' ? row.title : GROUP_LABEL[item.group]}));
  return <PopupMenu title={row.title} caption={`Automation actions · ${row.status}`} items={items} onPick={id => { const action = menu.find(item => item.id === id); if (action) onSelect(row, action); }} />;
}

export function Modal({title, onClose, children, footer}: {title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } else containDialogFocus(event); }}
        className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#1b3b59] bg-[#07192d] p-4 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-base font-bold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"><X aria-hidden="true" className="h-4 w-4" /></button>
        </div>
        <div className="mt-3 space-y-3 text-sm">{children}</div>
        <div className="mt-4 flex justify-end gap-2">{footer}</div>
      </div>
    </div>
  );
}

const secondary = 'rounded-lg border border-[#31516d] px-3 py-1.5 text-sm font-semibold hover:bg-white/10';
const input = 'w-full rounded-lg border border-[#31516d] bg-[#04101e] px-3 py-1.5 text-sm text-slate-100';
const when = (value: string | null) => (value ? new Date(value).toLocaleString() : '—');

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
}
function downloadReport(detail: Detail) {
  const lines = [['section', 'time', 'item', 'status_or_outcome', 'detail'],
    ...detail.runs.map(run => ['run', run.createdAt, run.origin, run.status, run.errorMessage ?? '']),
    ...detail.audit.map(entry => ['audit', entry.createdAt, entry.action, entry.outcome, entry.actorRole ?? ''])];
  const blob = new Blob([lines.map(line => line.map(csvCell).join(',')).join('\n')], {type: 'text/csv'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `automation-${detail.automation.id.slice(0, 8)}-report.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function RunList({runs}: {runs: RunRow[]}): React.JSX.Element {
  if (!runs.length) return <p className="text-xs text-slate-400">No runs have been recorded yet.</p>;
  return <ul className="space-y-1 text-xs">{runs.map(run => <li key={run.id} className="rounded border border-white/10 p-2"><strong>{run.status}</strong> · {run.origin.toLowerCase()} · attempt {run.attempts}<br /><span className="text-slate-400">{when(run.createdAt)}{run.errorMessage ? ` · ${run.errorMessage}` : ''}</span></li>)}</ul>;
}

/** The detail panels, confirmation dialogs and result notice. Everything shown comes from the service. */
export function AutomationMenuDialogs({state}: {state: ReturnType<typeof useAutomations>}): React.JSX.Element {
  const {view, confirm, notice, busy, formError} = state;
  const [title, setTitle] = useState('');
  const [detailText, setDetailText] = useState('');
  const [email, setEmail] = useState(true);
  const [push, setPush] = useState(true);
  const editId = confirm?.row.id;
  useEffect(() => {
    if (!confirm) return;
    setTitle(confirm.row.title); setDetailText(confirm.row.detail);
    setEmail(confirm.row.settings.notifyEmail ?? true); setPush(confirm.row.settings.notifyPush ?? true);
  }, [editId, confirm]);

  const fields = (): Record<string, unknown> => confirm?.action.api === 'edit' ? {title, detail: detailText}
    : confirm?.action.api === 'notifications' ? {notifyEmail: email, notifyPush: push} : {};

  const d = view?.detail;
  const body = view ? (
    view.error ? <p role="alert" className="text-xs text-rose-300">{view.error}</p>
    : !d ? <p className="text-xs text-slate-400">Loading…</p>
    : view.action.id === 'audit' ? (
      d.audit.length ? <ul className="space-y-1 text-xs">{d.audit.map(entry => <li key={entry.id} className="rounded border border-white/10 p-2"><strong>{entry.action}</strong> · {entry.outcome}<br /><span className="text-slate-400">{entry.actorRole ?? 'user'} · {when(entry.createdAt)}</span></li>)}</ul> : <p className="text-xs text-slate-400">No audit entries yet.</p>
    ) : view.action.id === 'history' || view.action.id === 'inspect-queue' || view.action.id === 'inspect-logs' ? <RunList runs={view.action.id === 'history' ? d.runs : d.runs.filter(run => ['PENDING', 'RUNNING'].includes(run.status))} />
    : view.action.id === 'report' ? <div className="space-y-2"><p className="text-xs text-slate-300">{d.runs.length} run(s) and {d.audit.length} audit entr{d.audit.length === 1 ? 'y' : 'ies'} for this automation.</p><button type="button" onClick={() => downloadReport(d)} className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-500">Download CSV</button></div>
    : <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-slate-400">Automation</dt><dd>{d.automation.title}</dd>
        <dt className="text-slate-400">What it does</dt><dd>{d.automation.detail}</dd>
        <dt className="text-slate-400">Status</dt><dd>{d.automation.status}{d.automation.escalated ? ' · escalated' : ''}{d.automation.pendingApproval ? ' · change awaiting approval' : ''}</dd>
        <dt className="text-slate-400">Last run</dt><dd>{when(d.automation.lastRunAt)}</dd>
        {d.automation.lastError ? <><dt className="text-slate-400">Last error</dt><dd>{d.automation.lastError}</dd></> : null}
        <dt className="text-slate-400">Alerts</dt><dd>{d.automation.settings.notifyEmail === false ? 'Email off' : 'Email on'} · {d.automation.settings.notifyPush === false ? 'Push off' : 'Push on'}</dd>
      </dl>
      {d.approvals.length ? <><p className="text-xs font-semibold text-slate-300">Change requests</p><ul className="space-y-1 text-xs">{d.approvals.map(item => <li key={item.id} className="rounded border border-white/10 p-2">{item.action} · <strong>{item.status}</strong>{item.decisionNote ? ` · ${item.decisionNote}` : ''}</li>)}</ul></> : null}
    </>
  ) : null;

  const needsForm = confirm?.action.api === 'edit' || confirm?.action.api === 'notifications';
  return (
    <>
      {notice ? (
        <div role={notice.tone === 'error' ? 'alert' : 'status'} className={`fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-lg border p-3 text-xs shadow-xl ${notice.tone === 'error' ? 'border-rose-400/40 bg-rose-950 text-rose-100' : notice.tone === 'wait' ? 'border-amber-400/40 bg-amber-950 text-amber-100' : 'border-emerald-400/40 bg-emerald-950 text-emerald-100'}`}>
          <span className="flex-1">{notice.text}</span>
          <button type="button" aria-label="Dismiss" onClick={state.dismissNotice} className="opacity-70 hover:opacity-100"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
      ) : null}
      {view ? (
        <Modal title={view.action.label} onClose={state.closeView} footer={<button type="button" onClick={state.closeView} className={secondary}>Close</button>}>{body}</Modal>
      ) : null}
      {confirm ? (
        <Modal
          title={`${confirm.action.label}?`}
          onClose={state.closeConfirm}
          footer={<>
            <button type="button" onClick={state.closeConfirm} disabled={busy} className={secondary}>Keep as is</button>
            <button type="button" onClick={() => void state.apply(fields())} disabled={busy} className={`rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60 ${confirm.action.danger ? 'bg-rose-600 hover:bg-rose-500' : 'bg-violet-600 hover:bg-violet-500'}`}>{busy ? 'Working…' : confirm.action.approval ? 'Send for approval' : confirm.action.label}</button>
          </>}
        >
          <p>{confirm.action.hint} This applies to <strong>{confirm.row.title}</strong>.</p>
          {confirm.action.api === 'edit' ? <div className="space-y-2"><label className="block text-xs text-slate-300">Name<input className={input} value={title} maxLength={120} onChange={event => setTitle(event.target.value)} /></label><label className="block text-xs text-slate-300">Description<input className={input} value={detailText} maxLength={300} onChange={event => setDetailText(event.target.value)} /></label></div> : null}
          {confirm.action.api === 'notifications' ? <div className="space-y-1 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={email} onChange={event => setEmail(event.target.checked)} /> Email me</label><label className="flex items-center gap-2"><input type="checkbox" checked={push} onChange={event => setPush(event.target.checked)} /> Push notification</label></div> : null}
          {confirm.action.api === 'delete' || confirm.action.api === 'archive' ? <p className="text-xs text-slate-300">Run records and the audit trail are never deleted.</p> : null}
          {confirm.action.approval ? <p className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100"><ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> This is a high-risk change. Nothing changes until a different, authorised person approves it.</p> : null}
          {formError ? <p role="alert" className="rounded-lg border border-rose-400/40 bg-rose-500/10 p-2 text-xs text-rose-200">{formError}</p> : null}
          <p className="text-xs text-slate-400">{needsForm ? 'Saved only after the service confirms it. ' : ''}Every attempt is written to the audit trail.</p>
        </Modal>
      ) : null}
    </>
  );
}

'use client';

import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import type {KeyboardEvent} from 'react';
import {EllipsisVertical, ShieldAlert, X} from 'lucide-react';
import {containDialogFocus} from '@/lib/dialog-focus';
import type {RecentAutomation} from './automation-data';
import {GROUP_LABEL, buildMenu} from './automation-menu-data';
import type {AutomationStatus, MenuAction} from './automation-menu-data';

export type AutomationRow = Omit<RecentAutomation, 'status'> & {status: AutomationStatus};
type LogEntry = {at: string; automationId: string; automation: string; action: string; outcome: string};
type Pending = {row: AutomationRow; action: MenuAction};

const PREVIEW_NOTE = 'Preview: this page uses sample data, so nothing was sent to your account or devices.';
const now = () => new Date().toLocaleString();

/**
 * State for the Recent Automations list. Every menu choice is written to a session audit log (who, when, which automation,
 * what, outcome). Pausing, enabling, archiving and deleting only change this preview list; run records are never removed.
 */
export function useRecentAutomations(initial: ReadonlyArray<RecentAutomation>) {
  const [rows, setRows] = useState<AutomationRow[]>(() => initial.map(item => ({...item})));
  const [log, setLog] = useState<LogEntry[]>([]);
  const [view, setView] = useState<Pending | null>(null);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [notice, setNotice] = useState('');

  const record = useCallback((row: AutomationRow, action: MenuAction, outcome: string) => {
    setLog(previous => [{at: now(), automationId: row.id, automation: row.title, action: action.label, outcome}, ...previous]);
  }, []);

  const select = useCallback((row: AutomationRow, action: MenuAction) => {
    setNotice('');
    if (action.mode === 'view') { record(row, action, 'Viewed'); setView({row, action}); }
    else setConfirm({row, action});
  }, [record]);

  const apply = useCallback(() => {
    if (!confirm) return;
    const {row, action} = confirm;
    if (action.id === 'pause') setRows(previous => previous.map(item => item.id === row.id ? {...item, status: 'Disabled'} : item));
    if (action.id === 'enable') setRows(previous => previous.map(item => item.id === row.id ? {...item, status: 'Executed'} : item));
    if (action.id === 'archive' || action.id === 'delete') setRows(previous => previous.filter(item => item.id !== row.id));
    const outcome = action.approval ? 'Awaiting second approval (preview)' : 'Recorded (preview)';
    record(row, action, outcome);
    setNotice(`${action.label}: ${row.title}. ${action.approval ? 'This change needs a second person to approve it. ' : ''}${PREVIEW_NOTE}`);
    setConfirm(null);
  }, [confirm, record]);

  return {rows, log, view, confirm, notice, select, apply, closeView: () => setView(null), closeConfirm: () => setConfirm(null), dismissNotice: () => setNotice('')};
}

export function AutomationRowMenu({row, onSelect}: {row: AutomationRow; onSelect: (row: AutomationRow, action: MenuAction) => void}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({top: 0, left: 0});
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = buildMenu(row.kind, row.status);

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
    menu.current.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', onPointer);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      window.removeEventListener('resize', onScroll);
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
        aria-label={`Actions for ${row.title}`}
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
          aria-label={`${row.title} actions`}
          onKeyDown={onKeyDown}
          style={{position: 'fixed', top: pos.top, left: pos.left}}
          className="z-50 max-h-[min(70vh,520px)] w-[300px] overflow-y-auto rounded-xl border border-[#1b3b59] bg-[#0a2036] py-1.5 shadow-[0_18px_45px_rgba(0,0,0,.5)]"
        >
          <p className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Automation actions · {row.status}</p>
          {items.map(item => {
            const heading = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {heading ? <p className="mt-1 border-t border-white/5 px-3 pb-0.5 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{item.group === 'specific' ? row.title : GROUP_LABEL[item.group]}</p> : null}
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => { close(false); onSelect(row, item); }}
                  className={`flex w-full flex-col items-start px-3 py-1.5 text-left hover:bg-white/10 focus:bg-white/10 focus:outline-none ${item.danger ? 'text-rose-300' : 'text-slate-100'}`}
                >
                  <span className="text-[13px] font-semibold">{item.label}{item.approval ? <span className="ml-1.5 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-300">needs approval</span> : null}</span>
                  <span className="text-[11px] text-slate-400">{item.hint}</span>
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

function Modal({title, onClose, children, footer}: {title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode}): React.JSX.Element {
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
        className="w-full max-w-md rounded-xl border border-[#1b3b59] bg-[#07192d] p-4 text-slate-100 shadow-2xl"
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

/** The detail panel, confirmation dialog and result notice for the Recent Automations menu. */
export function AutomationMenuDialogs({state}: {state: ReturnType<typeof useRecentAutomations>}): React.JSX.Element {
  const {view, confirm, log, notice} = state;
  const mine = view ? log.filter(entry => entry.automationId === view.row.id) : [];
  return (
    <>
      {notice ? (
        <div role="status" className="fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-lg border border-[#31516d] bg-[#0a2036] p-3 text-xs text-slate-200 shadow-xl">
          <span className="flex-1">{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={state.dismissNotice} className="text-slate-400 hover:text-white"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
      ) : null}
      {view ? (
        <Modal title={`${view.action.label}`} onClose={state.closeView} footer={<button type="button" onClick={state.closeView} className={secondary}>Close</button>}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-slate-400">Automation</dt><dd>{view.row.title}</dd>
            <dt className="text-slate-400">What it does</dt><dd>{view.row.detail}</dd>
            <dt className="text-slate-400">Status</dt><dd>{view.row.status}</dd>
            <dt className="text-slate-400">Last run</dt><dd>{view.row.time}</dd>
            <dt className="text-slate-400">Reference</dt><dd>{view.row.id}</dd>
          </dl>
          {view.action.id === 'audit' ? (
            mine.length ? (
              <ul className="space-y-1 text-xs">{mine.map((entry, index) => <li key={index} className="rounded border border-white/10 p-2"><strong>{entry.action}</strong> · {entry.outcome}<br /><span className="text-slate-400">You · {entry.at}</span></li>)}</ul>
            ) : <p className="text-xs text-slate-400">No actions from this session yet.</p>
          ) : null}
          <p className="rounded-lg border border-violet-400/30 bg-violet-500/10 p-2 text-xs text-violet-100">{PREVIEW_NOTE} {view.action.hint} The live record needs the connected automation service.</p>
        </Modal>
      ) : null}
      {confirm ? (
        <Modal
          title={`${confirm.action.label}?`}
          onClose={state.closeConfirm}
          footer={<>
            <button type="button" onClick={state.closeConfirm} className={secondary}>Keep as is</button>
            <button type="button" onClick={state.apply} className={`rounded-lg px-3 py-1.5 text-sm font-semibold text-white ${confirm.action.danger ? 'bg-rose-600 hover:bg-rose-500' : 'bg-violet-600 hover:bg-violet-500'}`}>{confirm.action.label}</button>
          </>}
        >
          <p>{confirm.action.hint} This applies to <strong>{confirm.row.title}</strong>.</p>
          {confirm.action.id === 'delete' || confirm.action.id === 'archive' ? <p className="text-xs text-slate-300">Run records and audit evidence are never deleted, even when the automation is removed.</p> : null}
          {confirm.action.approval ? <p className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-xs text-amber-100"><ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> This is a high-risk change. It takes effect only after a second person approves it.</p> : null}
          {confirm.action.id === 'sim-ownership' ? <p className="text-xs text-slate-300">Device ownership is always verified. An automation can never skip that check.</p> : null}
          <p className="text-xs text-slate-400">This action is written to the audit log.</p>
        </Modal>
      ) : null}
    </>
  );
}

'use client';

/*
 * Row actions for the Recent Backup Snapshots table: the "..." menu, the snapshot details dialog (the Eye) and the cancel/delete confirmation. Menus and dialogs are drawn at the top
 * level of the page (portal), because the table sits inside a scrolling container that would clip them.
 */
import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {toast} from 'sonner';
import {CheckCircle2, Clock, Copy, Eye, FlaskConical, MoreHorizontal, RotateCcw, Trash2, X} from 'lucide-react';
import type {DeviceBackup} from '@/features/backups/services/backup.api';

const GIB = 1024 ** 3;
export function snapshotSize(bytes: number) {
  const n = Number(bytes || 0);
  return n >= GIB ? `${(n / GIB).toFixed(2)} GB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
const when = (value?: string) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '—');
const label = (backup: DeviceBackup) => String(backup.metadata?.label || `${backup.backupType} Backup`);
const pretty = (value: string) => value.replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());

/** What the status means and what happens next, in plain words. */
export function statusExplanation(backup: DeviceBackup): {title: string; body: string} {
  switch (backup.status) {
    case 'QUEUED':
      return {
        title: 'Waiting for the phone',
        body: 'A backup request was sent to the phone. No staff or admin approval is needed. It starts when the phone picks it up: iSaveCloud must be open on the phone (in the foreground, signed in) and something must be chosen to back up under Storage & Backup (a folder, Photos & videos, or Contacts). The phone then encrypts it and uploads it. The request expires one hour after it was created. You can cancel it from the menu.',
      };
    case 'RUNNING':
      return {title: 'In progress', body: 'The phone is uploading the encrypted backup. Keep it on Wi-Fi and powered.'};
    case 'COMPLETED':
      return {title: 'Completed', body: 'The encrypted backup is stored. You can test that it can be restored, or restore it to a verified device.'};
    case 'FAILED':
      return {title: 'Failed', body: String(backup.metadata?.failureReason || 'The backup did not finish. You can remove it and start a new one.')};
    default:
      return {title: pretty(String(backup.status)), body: 'This backup is no longer available to restore.'};
  }
}

export function SnapshotMenu({backup, onDetails, onRestore, onTest, onRemove}: {backup: DeviceBackup; onDetails: (b: DeviceBackup) => void; onRestore: (b: DeviceBackup) => void; onTest: (b: DeviceBackup) => void; onRemove: (b: DeviceBackup) => void}) {
  const [at, setAt] = useState<{top: number; right: number} | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setAt(null); button.current?.focus(); } };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', key); };
  }, [at]);
  const done = backup.status === 'COMPLETED';
  const item = 'flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40';
  const run = (fn: () => void) => () => { setAt(null); fn(); };
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        onClick={() => { const r = button.current?.getBoundingClientRect(); if (r) setAt(at ? null : {top: r.bottom + 4, right: window.innerWidth - r.right}); }}
        className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e] hover:bg-[#244a6e]">
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {at ? createPortal(
        <>
          <div className="fixed inset-0 z-[1999]" onClick={() => setAt(null)} aria-hidden="true" />
          <div role="menu" style={{top: at.top, right: at.right}} className="fixed z-[2000] w-52 rounded-lg border border-[#294866] bg-[#071a31] p-1 text-slate-100 shadow-2xl">
            <button role="menuitem" type="button" className={item} onClick={run(() => onDetails(backup))}><Eye className="h-3.5 w-3.5" /> View details</button>
            <button role="menuitem" type="button" className={item} disabled={!done} title={done ? undefined : 'Only a completed backup can be tested'} onClick={run(() => onTest(backup))}><FlaskConical className="h-3.5 w-3.5" /> Test restore</button>
            <button role="menuitem" type="button" className={item} disabled={!done} title={done ? undefined : 'Only a completed backup can be restored'} onClick={run(() => onRestore(backup))}><RotateCcw className="h-3.5 w-3.5" /> Restore to a device</button>
            <button role="menuitem" type="button" className={item} onClick={run(() => { void navigator.clipboard?.writeText(backup.id).then(() => toast.success('Snapshot ID copied.'), () => toast.error('Could not copy. Select the ID in the details instead.')); })}><Copy className="h-3.5 w-3.5" /> Copy snapshot ID</button>
            <div className="my-1 border-t border-[#1d3a5b]" />
            <button role="menuitem" type="button" className={`${item} text-rose-300`} onClick={run(() => onRemove(backup))}><Trash2 className="h-3.5 w-3.5" /> {done ? 'Delete snapshot…' : 'Cancel and remove…'}</button>
          </div>
        </>,
        document.body,
      ) : null}
    </>
  );
}

export function SnapshotDetailsDialog({backup, close, onRestore, onTest, onRemove}: {backup: DeviceBackup; close: () => void; onRestore: (b: DeviceBackup) => void; onTest: (b: DeviceBackup) => void; onRemove: (b: DeviceBackup) => void}) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  const explain = statusExplanation(backup);
  const done = backup.status === 'COMPLETED';
  const m = backup.metadata || {};
  const rows: Array<[string, string]> = [
    ['Snapshot ID', backup.id],
    ['Source device', `${backup.device?.name || 'Registered device'}${backup.deviceId ? ` · ${backup.deviceId}` : ''}`],
    ['Type', pretty(backup.backupType)],
    ['Status', pretty(String(backup.status))],
    ['Size', snapshotSize(backup.sizeBytes)],
    ['Encrypted', backup.encrypted ? 'Yes (AES-256-GCM, on the device)' : 'No'],
    ['Files', m.fileCount != null ? Number(m.fileCount).toLocaleString() : '—'],
    ['Created', when(backup.createdAt)],
    ['Completed', done ? when(backup.completedAt) : '—'],
    ['Keeps for', m.retentionDays ? `${m.retentionDays} days` : '—'],
    ['Network', m.networkPolicy ? pretty(String(m.networkPolicy)) : '—'],
    ['Checksum', backup.checksum ? `${backup.checksum.slice(0, 16)}…` : '—'],
  ];
  return createPortal(
    <div className="fixed inset-0 z-[2000]" role="presentation">
      <button type="button" aria-label="Close details" tabIndex={-1} onClick={close} className="absolute inset-0 h-full w-full cursor-default bg-black/60 backdrop-blur-[2px]" />
      <div role="dialog" aria-modal="true" aria-label={`${label(backup)} details`} className="absolute right-0 top-0 flex h-dvh w-full max-w-[440px] flex-col border-l border-[#17304f] bg-[#071321] text-white shadow-[-18px_0_48px_rgba(0,0,0,.45)]">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[#17304f] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">Snapshot</p>
            <h2 className="truncate text-base font-extrabold">{label(backup)}</h2>
          </div>
          <button type="button" aria-label="Close" onClick={close} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-300 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          <div className={`rounded-lg border p-3 text-xs leading-5 ${backup.status === 'FAILED' ? 'border-rose-500/30 bg-rose-500/5' : done ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-blue-500/30 bg-blue-500/5'}`}>
            <p className="flex items-center gap-1.5 text-[13px] font-bold">{done ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <Clock className="h-4 w-4 text-blue-300" />}{explain.title}</p>
            <p className="mt-1 text-slate-300">{explain.body}</p>
          </div>
          <dl className="divide-y divide-[#12263f] rounded-lg border border-[#17304f] bg-[#091727]">
            {rows.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[112px_1fr] gap-2 px-3 py-1.5 text-xs">
                <dt className="font-medium text-slate-400">{k}</dt>
                <dd className="min-w-0 select-text break-words font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[#17304f] px-4 py-2.5">
          <button type="button" disabled={!done} onClick={() => { close(); onTest(backup); }} className="h-8 rounded-lg border border-[#294866] px-3 text-xs font-bold hover:bg-white/5 disabled:opacity-40">Test restore</button>
          <button type="button" disabled={!done} onClick={() => { close(); onRestore(backup); }} className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-bold hover:bg-blue-500 disabled:opacity-40">Restore…</button>
          <button type="button" onClick={() => { close(); onRemove(backup); }} className="h-8 rounded-lg border border-rose-500/50 px-3 text-xs font-bold text-rose-300 hover:bg-rose-500/10">{done ? 'Delete…' : 'Cancel and remove…'}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

export function RemoveSnapshotDialog({backup, close, confirm}: {backup: DeviceBackup; close: () => void; confirm: () => Promise<void>}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const done = backup.status === 'COMPLETED';
  async function go() {
    setBusy(true);
    setError('');
    try { await confirm(); }
    catch (cause) {
      const raw = cause instanceof Error ? cause.message : 'The request failed.';
      try { setError(JSON.parse(raw).error || raw); } catch { setError(raw); }
    } finally { setBusy(false); }
  }
  return createPortal(
    <div className="fixed inset-0 z-[2000] grid place-items-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={done ? 'Delete snapshot' : 'Cancel and remove snapshot'}>
      <div className="w-full max-w-sm rounded-xl border border-[#294866] bg-[#071a31] p-4">
        <h2 className="text-base font-black">{done ? 'Delete this snapshot?' : 'Cancel and remove this backup?'}</h2>
        <p className="mt-1 text-xs leading-5 text-slate-300">
          {done
            ? `“${label(backup)}” (${snapshotSize(backup.sizeBytes)}) will be removed and its storage freed. This cannot be undone. A snapshot on legal hold cannot be deleted.`
            : `“${label(backup)}” has not finished. It will be removed so it no longer shows as queued. You can start a new backup afterwards.`}
        </p>
        {error ? <p role="alert" className="mt-2 text-xs font-semibold text-rose-300">{error}</p> : null}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={close} className="h-8 rounded-lg border border-[#294866] px-3 text-xs font-bold hover:bg-white/5">Keep it</button>
          <button type="button" disabled={busy} onClick={() => void go()} className="h-8 rounded-lg bg-rose-600 px-3 text-xs font-bold hover:bg-rose-500 disabled:opacity-60">{busy ? 'Working…' : done ? 'Delete' : 'Cancel and remove'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

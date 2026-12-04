'use client';
import {useEffect, useState} from 'react';
import {CheckCircle2, CircleAlert, Loader2, X} from 'lucide-react';
import {FINAL_COMMAND_STATES, getRemoteCommandStatus, type RemoteCommandStatus} from './device-command';

/**
 * Live progress of one remote lock carried out by the Android agent. It polls the owner-only status route; it never reads anything from the device or a push.
 * "Lock confirmed" appears only for execution_confirmed (the server verified the phone's signed evidence); queued, delivered and acknowledged never look done.
 */
const STEPS: Array<[RemoteCommandStatus['state'][], string]> = [
  [['queued', 'delivery_pending'], 'Sent'],
  [['delivered'], 'Collected by phone'],
  [['acknowledged', 'executing'], 'Phone handled it'],
  [['execution_confirmed'], 'Lock confirmed'],
];

function describe(s: RemoteCommandStatus | null): string {
  if (!s) return 'Requesting the lock…';
  switch (s.state) {
    case 'queued': return 'Lock requested. Waking the phone…';
    case 'delivery_pending': return s.wakeUp?.code === 'NO_PUSH_TOKEN' || s.wakeUp?.code === 'PUSH_NOT_CONFIGURED'
      ? 'Lock requested. The phone cannot be woken by push, so it will collect the lock at its next check-in (about every 15 minutes) if it is online.'
      : 'Wake-up sent. Waiting for the phone to collect the lock (it must be online).';
    case 'delivered': return 'The phone collected the lock and is carrying it out.';
    case 'acknowledged':
    case 'executing': return 'The phone says it handled the lock. Waiting for its proof before confirming.';
    case 'execution_confirmed': return 'Lock confirmed: the phone sent signed proof that Android locked it with its screen lock.';
    case 'expired': return s.failureCode === 'DEVICE_DID_NOT_REPORT'
      ? 'The phone collected the lock but never sent proof, so the lock is not confirmed.'
      : 'The phone did not collect the lock in time. It may be offline or switched off. Try again when it is back online.';
    case 'cancelled': return s.failureCode === 'OWNER_CHANGED' ? 'Cancelled: this device now belongs to another account.' : 'This lock request was cancelled.';
    case 'failed': return s.evidenceReasons?.length
      ? `Lock not confirmed. ${s.evidenceReasons.join(' ')}`
      : `The phone could not lock (${(s.failureCode || 'unknown reason').replace(/_/g, ' ').toLowerCase()}).`;
    default: return 'Checking…';
  }
}

export function RemoteLockStatus({commandId, deviceName, onClose}: {commandId: string; deviceName: string; onClose: () => void}): React.JSX.Element {
  const [status, setStatus] = useState<RemoteCommandStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stop = false; let timer: number | undefined; let delay = 2000;
    const started = Date.now();
    const load = async () => {
      try {
        const next = await getRemoteCommandStatus(commandId);
        if (stop) return;
        setStatus(next); setError('');
        if (FINAL_COMMAND_STATES.has(next.state)) return;
      } catch {
        if (!stop) setError('Could not refresh the status. Retrying…');
      }
      // A reported lock may arrive late (the phone was offline after acting), so keep following, slower, for up to a day.
      if (Date.now() - started > 10 * 60_000) delay = 30_000;
      if (!stop && Date.now() - started < 24 * 3600_000) timer = window.setTimeout(load, delay);
    };
    void load();
    return () => { stop = true; if (timer) window.clearTimeout(timer); };
  }, [commandId]);

  const state = status?.state;
  const confirmed = state === 'execution_confirmed';
  const bad = state === 'failed' || state === 'expired' || state === 'cancelled';
  const reached = STEPS.findIndex(([states]) => state !== undefined && states.includes(state));
  return (
    <div role="status" aria-live="polite" className={`rounded-lg border px-4 py-3 text-sm xl:shrink-0 xl:py-2 xl:text-xs ${confirmed ? 'border-green-500/40 bg-green-500/10 text-green-100' : bad ? 'border-red-500/40 bg-red-500/10 text-red-100' : 'border-blue-500/40 bg-blue-500/10 text-blue-100'}`}>
      <div className="flex items-start gap-3">
        {confirmed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-400"/> : bad ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400"/> : <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-300"/>}
        <div className="min-w-0 flex-1">
          <b className="block">Remote lock · {deviceName}</b>
          <span className="block">{describe(status)}</span>
          {error ? <span className="block text-amber-300">{error}</span> : null}
          {!bad ? (
            <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]" aria-label="Lock progress">
              {STEPS.map(([, label], index) => (
                <li key={label} className={index <= reached ? (index === STEPS.length - 1 ? 'font-bold text-green-300' : 'text-slate-100') : 'text-slate-500'}>
                  {index <= reached ? '●' : '○'} {label}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        <button type="button" onClick={onClose} aria-label="Dismiss lock status" className="rounded p-1 text-slate-300 hover:bg-white/10"><X className="h-4 w-4"/></button>
      </div>
    </div>
  );
}

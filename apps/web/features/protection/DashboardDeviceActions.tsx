'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {Lock, ShieldAlert, ShieldCheck, ShieldQuestion} from 'lucide-react';
import {Dialog, DialogContent, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {liveRequest} from '@/lib/live-api-client';
import {DeviceSecuritySheet} from '@/features/protection/DeviceSecuritySheet';
import {ProtectionMoreMenu} from '@/features/protection/ProtectionMoreMenu';
import {describeCommandError, sendDeviceCommand} from '@/features/protection/device-command';

/**
 * The Protection column of the dashboard's device list: quick security actions without opening the device page.
 *   Shield  protection status (opens the read-only security panel)
 *   Lock    remote lock, behind a confirmation, with the real command status
 *   More    every other device-protection action (locate, lost mode, backup, history, settings…)
 * A command is never shown as done because it was clicked. The status follows what the device reports:
 * Pending, Delivered, Acknowledged, Executed, Failed or Expired.
 */
type Protection = 'verified' | 'last_verified_offline' | 'unverified';
type CommandRow = {id: string; command: string; status: string; failureReason?: string | null};

const STAGES: Record<string, {label: string; tone: 'wait' | 'ok' | 'bad'; detail: string}> = {
  QUEUED: {label: 'Pending', tone: 'wait', detail: 'The lock is queued. It is sent when the device next checks in.'},
  SENT: {label: 'Delivered', tone: 'wait', detail: 'The request reached the device. Waiting for it to confirm.'},
  ACKNOWLEDGED: {label: 'Acknowledged', tone: 'wait', detail: 'The device accepted the request and is working on it.'},
  RUNNING: {label: 'Acknowledged', tone: 'wait', detail: 'The device accepted the request and is working on it.'},
  COMPLETED: {label: 'Executed', tone: 'ok', detail: 'The device reported that it is locked.'},
  FAILED: {label: 'Failed', tone: 'bad', detail: 'The device could not lock. Nothing was changed.'},
  EXPIRED: {label: 'Expired', tone: 'bad', detail: 'The device did not pick up the request in time. Try again when it is online.'},
};
const ACTIVE = ['QUEUED', 'SENT', 'ACKNOWLEDGED', 'RUNNING'];
const iconButton = 'grid h-7 w-7 place-items-center rounded-md transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400';

export function DashboardDeviceActions({device, online, onChanged}: {device: {id: string; name: string}; online: boolean; onChanged?: () => void}) {
  const router = useRouter();
  const [protection, setProtection] = useState<Protection | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [command, setCommand] = useState<CommandRow | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const id = encodeURIComponent(device.id);

  useEffect(() => {
    let stop = false;
    liveRequest<{protectionStatus: Protection}>(`/devices/${id}/protection`)
      .then(value => { if (!stop) setProtection(value.protectionStatus); })
      .catch(() => { if (!stop) setProtection(null); });
    return () => { stop = true; };
  }, [id]);

  const latestLock = useCallback(async () => {
    const list = await liveRequest<CommandRow[]>(`/devices/${id}/commands`);
    return list.find(item => item.command === 'REMOTE_LOCK') || null;
  }, [id]);

  // While a lock request is in flight, follow what the device reports.
  useEffect(() => {
    if (!lockOpen || !command || !ACTIVE.includes(String(command.status).toUpperCase())) return;
    timer.current = setInterval(() => {
      void latestLock().then(next => next && setCommand(next)).catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer.current);
  }, [lockOpen, command, latestLock]);

  async function sendLock() {
    setBusy(true);
    setError('');
    try {
      await sendDeviceCommand(device.id, 'REMOTE_LOCK', 'Lock requested from the Dashboard');
      setCommand((await latestLock()) || {id: 'pending', command: 'REMOTE_LOCK', status: 'QUEUED'});
      onChanged?.();
    } catch (cause) {
      setError(describeCommandError(cause));
    } finally {
      setBusy(false);
    }
  }
  const stage = command ? STAGES[String(command.status).toUpperCase()] : null;
  const closeLock = () => { setLockOpen(false); setCommand(null); setError(''); };

  const shield = protection === 'verified'
    ? {Icon: ShieldCheck, color: 'text-green-400', label: 'Protected'}
    : protection === 'last_verified_offline'
    ? {Icon: ShieldAlert, color: 'text-amber-400', label: 'Last verified earlier (device offline)'}
    : {Icon: ShieldQuestion, color: 'text-slate-400', label: 'Protection not verified'};

  return (
    <span className="flex items-center gap-0.5" onClick={event => event.stopPropagation()}>
      <button type="button" className={`${iconButton} ${shield.color}`} aria-label={`Protection status for ${device.name}: ${shield.label}`} title={`Protection status · ${shield.label}`} onClick={() => setStatusOpen(true)}>
        <shield.Icon className="h-4 w-4" />
      </button>
      <button type="button" className={`${iconButton} ${online ? 'text-green-400' : 'text-slate-400'}`} aria-label={`Remote lock ${device.name}`} title={online ? 'Remote lock' : 'Remote lock · device is offline'} onClick={() => setLockOpen(true)}>
        <Lock className="h-4 w-4" />
      </button>
      <ProtectionMoreMenu device={device} className={`${iconButton} text-slate-300`} onOpenDetails={deviceId => router.push(`/devices?device=${encodeURIComponent(deviceId)}`)} onChanged={() => onChanged?.()} />

      <DeviceSecuritySheet deviceId={statusOpen ? device.id : null} onClose={() => setStatusOpen(false)} />

      <Dialog open={lockOpen} onOpenChange={open => { if (!open) closeLock(); }}>
        <DialogContent className="max-w-md border-slate-800! bg-[#071426]! text-white!">
          <DialogHeader><DialogTitle>{command ? `Lock request · ${device.name}` : `Lock ${device.name}?`}</DialogTitle></DialogHeader>
          {!command ? (
            <>
              <p className="mt-2 text-sm text-slate-300">
                This asks the device to lock the next time it checks in. You may be asked to confirm your two-step code. It is not locked until the device reports it.
              </p>
              {!online ? <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">This device is offline, so the request may wait or expire. The last known status stays visible.</p> : null}
              {error ? <p role="alert" className="mt-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-200">{error}</p> : null}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" className="rounded-lg border border-[#245078] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5" onClick={closeLock}>Cancel</button>
                <button type="button" disabled={busy} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50" onClick={() => void sendLock()}>{busy ? 'Sending…' : 'Request lock'}</button>
              </div>
            </>
          ) : (
            <div className="mt-2" role="status">
              <p className="flex items-center gap-2 text-sm">
                Status:
                <b className={`rounded-full px-2.5 py-0.5 text-xs ${stage?.tone === 'ok' ? 'bg-green-500/20 text-green-300' : stage?.tone === 'bad' ? 'bg-red-500/20 text-red-300' : 'bg-blue-500/20 text-blue-200'}`}>{stage?.label || command.status}</b>
              </p>
              <p className="mt-2 text-sm text-slate-300">{stage?.detail || 'Waiting for the device to report.'}</p>
              {command.failureReason ? <p className="mt-1 text-xs text-slate-400">{command.failureReason}</p> : null}
              <div className="mt-4 flex justify-end"><button type="button" className="rounded-lg border border-[#245078] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5" onClick={closeLock}>Close</button></div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </span>
  );
}

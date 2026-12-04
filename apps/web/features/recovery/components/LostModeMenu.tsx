'use client';

import React, {useCallback, useEffect, useState} from 'react';
import {AlertTriangle, Loader2, MessageSquare, Phone, ShieldAlert, StopCircle, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {lostModeApi} from '../services/lost-mode.api';
import {useI18n} from '@/components/i18n-provider';

type Command = {id: string; command: string; status: string; failureReason?: string | null; issuedAt?: string};
type StatusResponse = {lostMode?: {id?: string; status?: string; ownerMessage?: string; callbackNumber?: string} | null; commands?: Command[]};

export function LostModeMenu({recoveryCaseId, deviceName, open, onOpenChange, onActivated, onStopped}: {
  recoveryCaseId: string;
  deviceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onActivated?: () => void;
  onStopped?: () => void;
}) {
  const {t} = useI18n();
  const [loading, setLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [lostModeStatus, setLostModeStatus] = useState<StatusResponse | null>(null);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [ownerMessage, setOwnerMessage] = useState(t('web.lostModeMenu.thisDeviceHasBeenReported'));
  const [callbackNumber, setCallbackNumber] = useState('');

  const loadStatus = useCallback(async () => {
    if (!recoveryCaseId) return;
    setStatusLoading(true);
    try {
      const status = await lostModeApi.status(recoveryCaseId) as StatusResponse;
      setLostModeStatus(status);
      setStatusError('');
      if (status.lostMode?.ownerMessage) setOwnerMessage(status.lostMode.ownerMessage);
      if (status.lostMode?.callbackNumber) setCallbackNumber(status.lostMode.callbackNumber);
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : 'Could not load Lost Mode status.');
    } finally {
      setStatusLoading(false);
    }
  }, [recoveryCaseId]);

  useEffect(() => {
    if (!open) return undefined;
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 5000);
    return () => clearInterval(timer);
  }, [open, loadStatus]);

  if (!open) return null;

  const sessionState = String(lostModeStatus?.lostMode?.status || '').toUpperCase();
  const isActive = sessionState === 'ACTIVE';
  const isPending = sessionState === 'PENDING';
  const isStopping = sessionState === 'STOPPING';
  const isFailed = sessionState === 'FAILED';
  const latest = lostModeStatus?.commands?.[0];
  const latestFailure = latest?.status === 'FAILED' ? latest.failureReason : '';
  const stateLabel = statusLoading && !lostModeStatus
    ? 'Loading status…'
    : isActive ? 'Active (device confirmed)' : isPending ? 'Waiting for device' : isStopping ? 'Stop waiting for device' : isFailed ? 'Activation failed' : 'Not active';

  async function activate() {
    setLoading(true);
    setError('');
    try {
      await lostModeApi.activate(recoveryCaseId, {ownerMessage: ownerMessage.trim(), callbackNumber: callbackNumber.trim()});
      await loadStatus();
      onActivated?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not queue Lost Mode.');
    } finally {
      setLoading(false);
    }
  }

  async function stop() {
    setLoading(true);
    setError('');
    try {
      await lostModeApi.stop(recoveryCaseId, 'Owner verified recovery and requested Lost Mode stop.');
      await loadStatus();
      onStopped?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not queue the Lost Mode stop.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto my-3 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#071426] text-white shadow-2xl sm:my-6 sm:max-h-[calc(100dvh-3rem)] sm:rounded-3xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-800 p-4 sm:p-6">
          <div className="min-w-0">
            <p className="text-xs tracking-[0.2em] text-orange-300 sm:text-sm">{t('web.devices.lostMode')}</p>
            <h2 className="mt-1 truncate text-xl font-black sm:text-3xl">{deviceName}</h2>
            <p className="text-sm text-slate-400">Recovery mode for the selected case</p>
          </div>
          <Button size="icon" variant="outline" aria-label="Close Lost Mode" className="shrink-0 border-slate-700 bg-slate-900" onClick={() => onOpenChange(false)}><X className="h-5 w-5" /></Button>
        </header>

        <main className="overflow-y-auto p-4 sm:p-6">
          <div className="mb-5 rounded-xl border border-orange-900/50 bg-orange-950/30 p-4 sm:rounded-2xl sm:p-5">
            <div className="flex gap-3">
              <AlertTriangle className="h-6 w-6 shrink-0 text-orange-300" />
              <div>
                <h3 className="font-bold text-orange-200">{t('web.lostModeMenu.highSecurityRecoveryAction')}</h3>
                <p className="mt-1 text-sm text-orange-100/80">Lost Mode displays your recovery message in the managed Android app and enters its kiosk lock screen. The device must be enrolled as Android Device Owner and online with iSaveCloud active to receive commands. This release does not start live tracking, faster heartbeats, backup, contact alerts, SIM/tamper monitoring, or factory reset prevention.</p>
              </div>
            </div>
          </div>

          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:rounded-2xl">
              <span className="mb-2 flex items-center gap-2 text-sm font-semibold"><MessageSquare className="h-4 w-4 text-cyan-300" />Recovery message</span>
              <textarea maxLength={200} value={ownerMessage} onChange={event => setOwnerMessage(event.target.value)} className="min-h-28 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm outline-none focus:ring-2 focus:ring-cyan-500" />
              <span className="mt-1 block text-right text-xs text-slate-500">{ownerMessage.length}/200</span>
            </label>
            <label className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:rounded-2xl">
              <span className="mb-2 flex items-center gap-2 text-sm font-semibold"><Phone className="h-4 w-4 text-cyan-300" />Callback number</span>
              <input maxLength={32} value={callbackNumber} onChange={event => setCallbackNumber(event.target.value)} placeholder="+1 555-123-4567" className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none focus:ring-2 focus:ring-cyan-500" />
            </label>
          </section>

          <section className="mt-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:rounded-2xl sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold">Device status</h3>
                <p className="mt-1 text-sm text-slate-300" aria-live="polite">{stateLabel}</p>
              </div>
              <Badge className={isActive ? 'bg-emerald-950 text-emerald-300' : isFailed ? 'bg-red-950 text-red-300' : 'bg-slate-800 text-slate-300'}>{stateLabel}</Badge>
            </div>
            {statusError ? <p role="alert" className="mt-3 break-words text-sm text-amber-300">Status could not be refreshed: {statusError}</p> : null}
            {latestFailure ? <p role="alert" className="mt-3 break-words text-sm text-red-300">Device reported failure: {latestFailure}</p> : null}
            {error ? <p role="alert" className="mt-3 break-words text-sm text-red-300">{error}</p> : null}
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <Button disabled={loading || statusLoading || isActive || isPending || isStopping} onClick={() => void activate()} className="h-12 w-full bg-orange-500 text-slate-950 hover:bg-orange-400 sm:flex-1">
                {loading ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <ShieldAlert className="mr-2 h-5 w-5" />}
                {isPending ? 'Waiting for device' : 'Activate Lost Mode'}
              </Button>
              <Button disabled={loading || statusLoading || !isActive} onClick={() => void stop()} variant="outline" className="h-12 w-full border-red-900 bg-red-950/40 text-red-300 hover:bg-red-950/60 sm:flex-1">
                {loading ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <StopCircle className="mr-2 h-5 w-5" />}
                {isStopping ? 'Stop waiting for device' : 'Stop Lost Mode'}
              </Button>
            </div>
          </section>

          <section className="mt-5 rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:rounded-2xl sm:p-5">
            <h3 className="mb-3 font-bold">Recent device commands</h3>
            {lostModeStatus?.commands?.length ? <ul className="space-y-2" aria-live="polite">{lostModeStatus.commands.slice(0, 5).map(command => (
              <li key={command.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm">
                <span>{command.command === 'LOST_MODE_STOP' ? 'Stop Lost Mode' : 'Activate Lost Mode'}</span>
                <span className={command.status === 'COMPLETED' ? 'text-emerald-300' : command.status === 'FAILED' || command.status === 'EXPIRED' ? 'text-red-300' : 'text-amber-300'}>{command.status}</span>
              </li>
            ))}</ul> : <p className="text-sm text-slate-400">No Lost Mode commands have been issued for this case.</p>}
          </section>
        </main>
      </div>
    </div>
  );
}

'use client';

import {AlertTriangle, Lock, RotateCcw, ShieldCheck, Users} from 'lucide-react';
import type {Device} from '@/features/devices/types/device.types';
import type {RecoveryCase} from '../types/recovery.types';

type LostModePanelProps = {
  device: Device | null;
  recoveryCase: RecoveryCase | null;
  onOpenReport: () => void;
  onLockDevice: () => Promise<void> | void;
  onStartLostMode: () => Promise<void> | void;
  onNotifyTrustedContacts: () => Promise<void> | void;
  onGeneratePoliceReport: () => Promise<void> | void;
};

export function LostModePanel({
  device,
  recoveryCase,
  onOpenReport,
  onLockDevice,
  onStartLostMode,
  onNotifyTrustedContacts,
  onGeneratePoliceReport,
}: LostModePanelProps): React.JSX.Element {
  const actions = [
    {
      label: 'Report missing/stolen',
      detail: 'Open recovery case and preserve evidence',
      onClick: onOpenReport,
      icon: RotateCcw,
    },
    {
      label: 'Lock device',
      detail: 'Issue a safe lock command',
      onClick: onLockDevice,
      icon: Lock,
    },
    {
      label: 'Start Lost Mode',
      detail: 'Queue the consent-based Lost Mode command',
      onClick: onStartLostMode,
      icon: ShieldCheck,
    },
    {
      label: 'Notify trusted contacts',
      detail: 'Send approved contact notifications',
      onClick: onNotifyTrustedContacts,
      icon: Users,
    },
    {
      label: 'Generate police report',
      detail: 'Create a police-ready evidence package',
      onClick: onGeneratePoliceReport,
      icon: RotateCcw,
    },
  ] as const;

  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        <AlertTriangle className="h-5 w-5 text-amber-300" />
        <h2 className="text-xl font-black text-white">
          Lost/Stolen Recovery Module
        </h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        Manage the recovery flow with user consent, device enrollment, and
        evidence that can be shared with law enforcement or support.
      </p>

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        {actions.map(action => (
          <button
            key={action.label}
            type="button"
            onClick={() => void action.onClick()}
            className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-left transition hover:border-cyan-300/40">
            <div className="flex items-center gap-3">
              <action.icon className="h-4 w-4 text-cyan-300" />
              <span className="font-semibold text-white">{action.label}</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">{action.detail}</p>
          </button>
        ))}
      </div>

      <div className="mt-6 rounded-3xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-300">
        <p className="font-semibold text-white">Current case</p>
        <p className="mt-2">
          {recoveryCase
            ? `${recoveryCase.type} case ${recoveryCase.id.slice(0, 8)}... is ${
                recoveryCase.status
              }.`
            : device
            ? `No open recovery case for ${device.name}.`
            : 'Select a device to begin a recovery case.'}
        </p>
        <p className="mt-2 text-slate-400">
          Actions only use evidence that the user enrolled or consented to:
          backup snapshot, audit trail, command history, and last known
          location.
        </p>
      </div>
    </article>
  );
}

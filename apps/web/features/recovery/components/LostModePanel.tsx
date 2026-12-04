'use client';

import {AlertTriangle, Lock, RotateCcw, ShieldCheck, Users} from 'lucide-react';
import type {Device} from '@/features/devices/types/device.types';
import type {RecoveryCase} from '../types/recovery.types';
import {useI18n} from '@/components/i18n-provider';
import {DeviceImage} from '@/components/device-image';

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
  const {t} = useI18n();
  const actions = [
    {
      label: t('web.lostModePanel.reportMissingStolen'),
      detail: t('web.lostModePanel.openRecoveryCaseAndPreserve'),
      onClick: onOpenReport,
      icon: RotateCcw,
    },
    {
      label: t('web.advanced.lockDevice'),
      detail: t('web.lostModePanel.issueASafeLockCommand'),
      onClick: onLockDevice,
      icon: Lock,
    },
    {
      label: t('web.lostModePanel.startLostMode'),
      detail: t('web.lostModePanel.queueTheConsentBasedLost'),
      onClick: onStartLostMode,
      icon: ShieldCheck,
    },
    {
      label: t('web.lostModeMenu.notifyTrustedContacts'),
      detail: t('web.lostModePanel.sendApprovedContactNotifications'),
      onClick: onNotifyTrustedContacts,
      icon: Users,
    },
    {
      label: t('web.lostModePanel.generatePoliceReport'),
      detail: t('web.lostModePanel.createAPoliceReadyEvidence'),
      onClick: onGeneratePoliceReport,
      icon: RotateCcw,
    },
  ] as const;

  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        {device ? <DeviceImage deviceId={device.id} className="h-12 w-12 object-contain" /> : null}
        <AlertTriangle className="h-5 w-5 text-amber-300" />
        <h2 className="text-xl font-black text-white">
          {t('web.lostModePanel.lostStolenRecoveryModule')}
        </h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        {t('web.lostModePanel.manageTheRecoveryFlowWith')}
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
        <p className="font-semibold text-white">{t('web.lostModePanel.currentCase')}</p>
        <p className="mt-2">
          {recoveryCase
            ? `${recoveryCase.type} case ${recoveryCase.id.slice(0, 8)}... is ${
                recoveryCase.status
              }.`
            : device
            ? `No open recovery case for ${device.name}.`
            : t('web.lostModePanel.selectADeviceToBegin')}
        </p>
        <p className="mt-2 text-slate-400">
          {t('web.lostModePanel.actionsOnlyUseEvidenceThat')}
        </p>
      </div>
    </article>
  );
}

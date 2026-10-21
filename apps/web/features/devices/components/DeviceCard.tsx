'use client';

import {Button} from '@/components/ui/button';
import type {Device, DeviceCommandType} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceCardProps = {
  device: Device;
  onRemove: () => void;
  onCommand: (command: DeviceCommandType) => void;
  onOpenDetails: () => void;
  onRename: () => void;
};

export function DeviceCard({
  device,
  onRemove,
  onCommand,
  onOpenDetails,
  onRename,
}: DeviceCardProps) {
  const {t} = useI18n();
  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-white">{device.name}</h3>
          <p className="mt-1 text-sm text-slate-400">
            {device.type} • {device.model || t('web.deviceCard.unknownModel')}
          </p>
        </div>
        <StatusBadge status={device.status} />
      </div>

      <div className="mt-3 space-y-1 text-sm text-slate-400">
        <p>{t('web.deviceCard.serial')} {device.serialNumber || '-'}</p>
        <p>{t('web.recoveryTopSection.imei')} {device.imei || '-'}</p>
        <p>
          {t('web.billingPageClient.storage')} {device.storageUsedGb}/{device.storageTotalGb} {t('web.advanced.gb')}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" onClick={onOpenDetails}>
          {t('web.support.details')}
        </Button>
        <Button variant="outline" onClick={onRename}>
          {t('web.deviceCard.rename')}
        </Button>
        <Button variant="secondary" onClick={() => onCommand('SYNC_NOW')}>
          {t('web.deviceCard.sync')}
        </Button>
        <Button variant="secondary" onClick={() => onCommand('REMOTE_LOCK')}>
          {t('web.advanced.lock')}
        </Button>
        <Button variant="outline" onClick={onRemove}>
          {t('web.deviceCard.remove')}
        </Button>
      </div>
    </article>
  );
}

function StatusBadge({status}: {status: Device['status']}) {
  const toneClass =
    status === 'ONLINE'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-700'
      : status === 'LOCKED'
      ? 'bg-amber-500/20 text-amber-300 border-amber-700'
      : status === 'SYNCING'
      ? 'bg-sky-500/20 text-sky-300 border-sky-700'
      : 'bg-slate-600/20 text-slate-300 border-slate-700';

  return (
    <span
      className={`rounded-full border px-2 py-1 text-xs font-medium ${toneClass}`}>
      {status}
    </span>
  );
}

'use client';

import {ArrowRightLeft} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {Device} from '@/features/devices/types/device.types';
import type {DeviceBackup} from '../types/recovery.types';
import {useI18n} from '@/components/i18n-provider';

type TransferToDevicePanelProps = {
  backups: DeviceBackup[];
  targetDevices: Device[];
  onTransfer: (
    backupId: string,
    targetDeviceId: string,
  ) => Promise<void> | void;
};

export function TransferToDevicePanel({
  backups,
  targetDevices,
  onTransfer,
}: TransferToDevicePanelProps): React.JSX.Element {
  const {t} = useI18n();
  const [backupId, setBackupId] = useState(backups[0]?.id ?? '');
  const [targetDeviceId, setTargetDeviceId] = useState(
    targetDevices[0]?.id ?? '',
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!backupId && backups[0]) {
      setBackupId(backups[0].id);
    }
  }, [backupId, backups]);

  useEffect(() => {
    if (!targetDeviceId && targetDevices[0]) {
      setTargetDeviceId(targetDevices[0].id);
    }
  }, [targetDeviceId, targetDevices]);

  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        <ArrowRightLeft className="h-5 w-5 text-cyan-300" />
        <h2 className="text-xl font-black text-white">
          {t('web.transferToDevicePanel.transferBackupToAnotherDevice')}
        </h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        {t('web.transferToDevicePanel.restoreAUserOwnedEncrypted')}
      </p>

      <div className="mt-5 grid gap-4">
        <label className="space-y-2">
          <span className="text-sm font-semibold text-slate-200">
            {t('web.transferToDevicePanel.backupSnapshot')}
          </span>
          <select
            value={backupId}
            onChange={event => setBackupId(event.target.value)}
            className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm outline-none">
            {backups.map(backup => (
              <option key={backup.id} value={backup.id}>
                {backup.backupType} · {backup.createdAt}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-2">
          <span className="text-sm font-semibold text-slate-200">
            {t('web.transferToDevicePanel.targetRegisteredDevice')}
          </span>
          <select
            value={targetDeviceId}
            onChange={event => setTargetDeviceId(event.target.value)}
            className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm outline-none">
            {targetDevices.map(device => (
              <option key={device.id} value={device.id}>
                {device.name} · {device.type}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          disabled={!backupId || !targetDeviceId || submitting}
          onClick={async () => {
            setSubmitting(true);
            try {
              await onTransfer(backupId, targetDeviceId);
            } finally {
              setSubmitting(false);
            }
          }}
          className="rounded-2xl bg-cyan-400 px-4 py-3 text-sm font-black text-slate-950 disabled:opacity-60">
          {submitting ? t('web.transferToDevicePanel.transferring') : t('web.transferToDevicePanel.transferBackup')}
        </button>
      </div>
    </article>
  );
}

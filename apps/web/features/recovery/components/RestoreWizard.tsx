'use client';

import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useI18n} from '@/components/i18n-provider';

export function RestoreWizard({
  devices,
  backups,
  onRestore,
}: {
  devices: any[];
  backups: any[];
  onRestore: (payload: any) => Promise<void>;
}) {
  const {t} = useI18n();
  const [backupId, setBackupId] = useState('');
  const [sourceDeviceId, setSourceDeviceId] = useState('');
  const [targetDeviceId, setTargetDeviceId] = useState('');

  async function submit() {
    await onRestore({
      backupId,
      sourceDeviceId,
      targetDeviceId,
    });
  }

  if (backups.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-white">
        <h3 className="text-base font-bold">{t('web.caseOverview.backupRestore')}</h3>
        <p className="mt-1 text-sm text-slate-400">
          {t('web.restoreWizard.restoreToolsWillAppearWhen')}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 text-white">
      <h3 className="mb-4 text-lg font-bold">{t('web.restoreWizard.restoreToAnotherDevice')}</h3>

      <div className="space-y-3">
        <select
          aria-label={t('web.restoreWizard.backupSelector')}
          value={backupId}
          onChange={e => {
            setBackupId(e.target.value);
            const backup = backups.find(b => b.id === e.target.value);
            setSourceDeviceId(backup?.deviceId ?? '');
          }}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500">
          <option value="">{t('web.restoreWizard.selectBackup')}</option>
          {backups.map(backup => (
            <option key={backup.id} value={backup.id}>
              {backup.backupType} -{' '}
              {new Date(backup.createdAt).toLocaleString()}
            </option>
          ))}
        </select>

        <select
          aria-label={t('web.restoreWizard.targetDeviceSelector')}
          value={targetDeviceId}
          onChange={e => setTargetDeviceId(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500">
          <option value="">{t('web.restoreWizard.selectTargetDevice')}</option>
          {devices
            .filter(d => d.id !== sourceDeviceId)
            .map(device => (
              <option key={device.id} value={device.id}>
                {device.name} - {device.model ?? device.type}
              </option>
            ))}
        </select>

        <Button
          disabled={!backupId || !sourceDeviceId || !targetDeviceId}
          onClick={submit}
          className="w-full bg-cyan-400 text-slate-950 hover:bg-cyan-300">
          {t('web.restoreWizard.startRestore')}
        </Button>
      </div>
    </div>
  );
}

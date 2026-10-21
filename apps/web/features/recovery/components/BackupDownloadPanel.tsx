'use client';

import {Download} from 'lucide-react';
import type {DeviceBackup} from '../types/recovery.types';
import {useI18n} from '@/components/i18n-provider';

type BackupDownloadPanelProps = {
  backups: DeviceBackup[];
  onDownload: (backupId: string) => void;
};

export function BackupDownloadPanel({
  backups,
  onDownload,
}: BackupDownloadPanelProps): React.JSX.Element {
  const {t} = useI18n();
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        <Download className="h-5 w-5 text-emerald-300" />
        <h2 className="text-xl font-black text-white">{t('web.backupDownloadPanel.cloudBackupDownload')}</h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        {t('web.backupDownloadPanel.downloadOnlyBackupsYouOwn')}
      </p>

      <div className="mt-5 space-y-3">
        {backups.map(backup => (
          <div
            key={backup.id}
            className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold text-white">{backup.backupType}</p>
                <p className="mt-1 text-xs uppercase tracking-[0.18em] text-slate-500">
                  {backup.createdAt}
                </p>
                <p className="mt-2 text-sm text-slate-400">
                  {t('web.backupDownloadPanel.size')} {(backup.sizeBytes / (1024 * 1024)).toFixed(1)} {t('web.backupRestore.mb')}
                </p>
                <p className="mt-1 text-sm text-slate-400">
                  {t('web.backupDownloadPanel.encrypted')} {backup.encrypted ? t('web.profile.yes') : t('web.profile.no')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onDownload(backup.id)}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-black text-slate-950">
                {t('web.files.download')}
              </button>
            </div>
          </div>
        ))}
        {!backups.length ? (
          <p className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-400">
            {t('web.backupDownloadPanel.noBackupSnapshotsAreAvailable')}
          </p>
        ) : null}
      </div>
    </article>
  );
}

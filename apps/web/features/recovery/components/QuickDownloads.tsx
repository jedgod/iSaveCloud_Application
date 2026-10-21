'use client';

import {Download} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useI18n} from '@/components/i18n-provider';

export function QuickDownloads({
  activeCase,
  backups,
  onDownloadBackup,
  onDownloadPoliceReport,
  onDownloadEvidenceZip,
}: {
  activeCase: any;
  backups: any[];
  onDownloadBackup: (backupId: string) => void;
  onDownloadPoliceReport: () => void;
  onDownloadEvidenceZip: () => void;
}) {
  const {t} = useI18n();
  const disabledDownloadClass =
    'w-full justify-between border-slate-700 bg-slate-900 text-slate-400 disabled:opacity-50 hover:bg-slate-900';

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 text-white">
      <h3 className="mb-4 text-lg font-bold">{t('web.caseOverview.quickDownloads')}</h3>

      <div className="space-y-2">
        {backups.length === 0 ? (
          <p className="text-sm text-slate-400">{t('web.quickDownloads.noBackupsAvailableYet')}</p>
        ) : (
          backups.map(backup => (
            <Button
              key={backup.id}
              onClick={() => onDownloadBackup(backup.id)}
              variant="outline"
              className="w-full justify-between border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-900">
              {backup.backupType} {t('web.backendControls.backup')}
              <Download className="h-4 w-4" />
            </Button>
          ))
        )}

        <Button
          disabled={!activeCase}
          onClick={onDownloadPoliceReport}
          variant="outline"
          className={disabledDownloadClass}>
          {t('web.quickDownloads.policeReportPdf')}
          <Download className="h-4 w-4" />
        </Button>

        <Button
          disabled={!activeCase}
          onClick={onDownloadEvidenceZip}
          variant="outline"
          className={disabledDownloadClass}>
          {t('web.quickDownloads.evidencePackageZip')}
          <Download className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

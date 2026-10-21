'use client';

import {FileText} from 'lucide-react';
import type {RecoveryPoliceReport} from '../types/recovery.types';
import {useI18n} from '@/components/i18n-provider';

type PoliceReportPreviewProps = {
  report: RecoveryPoliceReport | null;
  onGenerate: () => Promise<void> | void;
  onExport: () => Promise<void> | void;
};

export function PoliceReportPreview({
  report,
  onGenerate,
  onExport,
}: PoliceReportPreviewProps): React.JSX.Element {
  const {t} = useI18n();
  return (
    <article className="rounded-3xl border border-white/10 bg-white/5 p-6">
      <div className="flex items-center gap-3">
        <FileText className="h-5 w-5 text-amber-300" />
        <h2 className="text-xl font-black text-white">{t('web.policeReportPreview.policeReportPreview')}</h2>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        {t('web.policeReportPreview.includesOwnerInformationDeviceDetails')}
      </p>

      <div className="mt-5 space-y-3">
        {report ? (
          <>
            <p className="text-sm text-slate-300">
              {t('web.policeReportPreview.report')} {report.exportName}
            </p>
            {report.sections.map(section => (
              <div
                key={section.title}
                className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <p className="font-semibold text-white">{section.title}</p>
                <div className="mt-3 grid gap-2 text-sm text-slate-400">
                  {section.items.map(item => (
                    <div
                      key={`${section.title}-${item.label}`}
                      className="flex items-center justify-between gap-3">
                      <span>{item.label}</span>
                      <span className="font-medium text-slate-200">
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-400">
            {t('web.policeReportPreview.generateAReportOnceA')}
          </div>
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void onGenerate()}
          className="rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-black text-slate-950">
          {t('web.policeReportPreview.generatePreview')}
        </button>
        <button
          type="button"
          onClick={() => void onExport()}
          className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-slate-200">
          {t('web.policeReportPreview.exportEvidenceTimeline')}
        </button>
      </div>
    </article>
  );
}

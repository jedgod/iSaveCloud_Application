'use client';

import {CheckCircle2} from 'lucide-react';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {useI18n} from '@/components/i18n-provider';

const workflow = [
  ['Report device missing or stolen', 'Completed'],
  ['Backend opens a Recovery Case', 'Completed'],
  ['Device marked lost & Lost Mode issued', 'Completed'],
  ['Agent locks device & reports signals', 'In progress'],
  ['Cloud backup available for download', 'Pending'],
  ['Police report package ready', 'Pending'],
];

export function RecoveryWorkflow() {
  const {t} = useI18n();
  return (
    <Card className="border-slate-800 bg-slate-900/80 text-white xl:col-span-4">
      <CardHeader className="pb-2">
        <CardTitle className="text-xl">{t('web.recoveryTopSection.recoveryWorkflow')}</CardTitle>
      </CardHeader>

      <CardContent className="space-y-2">
        {workflow.map(([label, status], i) => (
          <div
            key={label}
            className="flex gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-2">
            <div className="relative pt-0.5">
              <div
                className={
                  i < 3
                    ? 'text-emerald-400'
                    : i === 3
                    ? 'text-blue-400'
                    : 'text-slate-500'
                }>
                <CheckCircle2 className="h-4.5 w-4.5" />
              </div>
              {i < workflow.length - 1 ? (
                <span className="absolute left-1/2 top-5 h-5 w-px -translate-x-1/2 bg-slate-700" />
              ) : null}
            </div>
            <div>
              <p className="text-[13px] font-medium leading-tight text-slate-100">
                {label}
              </p>
              <p
                className={
                  i < 3
                    ? 'text-[12px] text-emerald-300'
                    : i === 3
                    ? 'text-[12px] text-blue-300'
                    : 'text-[12px] text-slate-500'
                }>
                {status}
              </p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

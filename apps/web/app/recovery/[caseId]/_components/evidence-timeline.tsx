'use client';

import {Clock} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card, CardContent} from '@/components/ui/card';
import {type EvidenceExportFormat} from '@/lib/evidence-export-api';
import {EvidenceExportMenu} from '@/components/recovery/evidence-export-menu';
import {EmptyState} from './shared-helpers';
import {useI18n} from '@/components/i18n-provider';

type EvidenceItem = {
  id: string;
  type: string;
  severity: string;
  title: string;
  description?: string | null;
  createdAt: string;
};

export function EvidenceTimeline({
  evidence,
  caseId,
  onRefresh,
  onExport,
}: {
  evidence: EvidenceItem[];
  caseId?: string | null;
  onRefresh?: () => void;
  onExport?: (format: EvidenceExportFormat) => void;
}) {
  const {t} = useI18n();
  return (
    <Card className="border-slate-600 bg-slate-900/95">
      <CardContent className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Clock className="h-5 w-5 text-cyan-300" />
            <div>
              <p className="text-lg font-bold text-white">{t('web.caseOverview.evidenceTimeline')}</p>
              <p className="text-sm text-slate-100">
                {t('web.evidenceTimeline.consentBasedEventsFromUnlock')}
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              variant="outline"
              className="border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-900"
              onClick={onRefresh}>
              {t('web.advanced.refresh')}
            </Button>
            <EvidenceExportMenu caseId={caseId} onExport={onExport} />
          </div>
        </div>

        {evidence.length === 0 ? (
          <EmptyState text={t('web.evidenceTimeline.noEvidenceEntriesYetFor')} />
        ) : (
          <div className="space-y-3">
            {evidence.map(item => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-600 bg-slate-950 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-cyan-200">
                      {item.type}
                    </p>
                    <p className="text-sm font-semibold text-white">
                      {item.title}
                    </p>
                    {item.description ? (
                      <p className="mt-1 text-sm text-slate-100">
                        {item.description}
                      </p>
                    ) : null}
                  </div>
                  <Badge className="border border-cyan-300/40 bg-cyan-500/20 text-cyan-100">
                    {item.severity}
                  </Badge>
                </div>
                <p className="mt-3 text-xs text-slate-300">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

'use client';

import {MapPin} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {useI18n} from '@/components/i18n-provider';

export function LocationMapPanel({activeCase}: {activeCase: any}) {
  const {t} = useI18n();
  const location = activeCase?.lastKnownLocation;
  const timestamp = activeCase?.openedAt
    ? new Date(activeCase.openedAt).toLocaleString()
    : t('web.locationMapPanel.noTimestampYet');

  return (
    <Card className="border-slate-800 bg-slate-900/80 text-white xl:col-span-4">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-xl">{t('web.recoveryTopSection.lastKnownLocation')}</CardTitle>
        <Badge className="border-emerald-400/30 bg-emerald-950/80 text-emerald-300">
          {t('web.recoveryTopSection.liveTracking')}
        </Badge>
      </CardHeader>

      <CardContent>
        <div className="relative h-44 overflow-hidden rounded-xl border border-slate-700 bg-[radial-gradient(circle_at_20%_20%,rgba(34,211,238,0.2),transparent_35%),radial-gradient(circle_at_80%_70%,rgba(59,130,246,0.2),transparent_40%),linear-gradient(180deg,#0b1222,#0a1020)]">
          <div className="absolute inset-0 bg-[linear-gradient(rgba(148,163,184,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.08)_1px,transparent_1px)] bg-size-[20px_20px] opacity-40" />
          <div className="absolute left-[14%] top-[64%] h-0.5 w-[72%] -rotate-8 bg-cyan-400/60" />
          <div className="absolute left-[20%] top-[62%] h-3 w-3 rounded-full border-2 border-cyan-200 bg-blue-500" />
          <div className="absolute left-[40%] top-[56%] h-3 w-3 rounded-full border-2 border-cyan-200 bg-blue-500" />
          <div className="absolute left-[62%] top-[47%] h-3 w-3 rounded-full border-2 border-cyan-200 bg-emerald-500" />
          <div className="absolute left-[78%] top-[66%] h-3 w-3 rounded-full border-2 border-cyan-200 bg-blue-500" />
          <MapPin className="absolute left-[54%] top-[50%] h-9 w-9 -translate-x-1/2 -translate-y-1/2 text-red-400 drop-shadow-[0_0_8px_rgba(248,113,113,0.8)]" />
        </div>

        <div className="mt-3 flex items-start justify-between gap-4">
          <div>
            <p className="text-[13px] font-semibold text-slate-200">
              {timestamp}
            </p>
            <p className="mt-1 text-xs text-slate-300">
              {location?.lat && location?.lng
                ? `Lat: ${location.lat}, Lng: ${location.lng}`
                : t('web.locationMapPanel.noLocationPointReportedYet')}
            </p>
            <p className="mt-1 text-xs text-slate-500">{t('web.locationMapPanel.accuracy8m')}</p>
          </div>
          <Button
            variant="outline"
            className="h-9 border-slate-700 bg-slate-950/70 text-[13px] text-slate-100 hover:bg-slate-900">
            {t('web.recoveryTopSection.viewTimeline')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

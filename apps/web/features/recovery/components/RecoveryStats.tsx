'use client';

import {CloudDownload, Lock, RotateCcw, Shield, Users} from 'lucide-react';
import {Card, CardContent} from '@/components/ui/card';
import {useI18n} from '@/components/i18n-provider';

export function RecoveryStats({stats}: {stats: any}) {
  const {t} = useI18n();
  const getValue = (...candidates: Array<string>) => {
    for (const key of candidates) {
      const value = stats?.[key];
      if (value !== undefined && value !== null) {
        return Number(value);
      }
    }

    return 0;
  };

  const items = [
    {
      icon: Shield,
      label: t('web.recoveryStats.openCases'),
      value: getValue('openCases', 'open_cases'),
      helper: 'View all cases ->',
      glow: 'bg-blue-500/20 text-blue-300',
      helperClass: 'text-cyan-300',
    },
    {
      icon: Lock,
      label: t('web.devices.lostModeActive'),
      value: getValue('lostModeActive', 'lost_mode_active'),
      helper: 'Devices protected',
      glow: 'bg-emerald-500/20 text-emerald-300',
      helperClass: 'text-slate-300',
    },
    {
      icon: CloudDownload,
      label: t('web.recoveryStats.backupsAvailable'),
      value: getValue('backupsAvailable', 'backups_available'),
      helper: t('web.recoveryStats.readyToDownload'),
      glow: 'bg-violet-500/20 text-violet-300',
      helperClass: 'text-slate-300',
    },
    {
      icon: RotateCcw,
      label: t('web.recoveryStats.restoreJobs'),
      value: getValue('restoreJobs', 'restore_jobs'),
      helper: 'In progress',
      glow: 'bg-amber-500/20 text-amber-300',
      helperClass: 'text-slate-300',
    },
    {
      icon: Users,
      label: t('web.caseOverview.trustedContacts'),
      value: getValue('trustedContacts', 'trusted_contacts'),
      helper: 'Contacted',
      glow: 'bg-yellow-500/20 text-yellow-300',
      helperClass: 'text-slate-300',
    },
  ];

  return (
    <section className="grid gap-3 xl:shrink-0 xl:grid-cols-5 xl:gap-2.5">
      {items.map(({icon: Icon, ...item}) => (
        <Card
          key={item.label}
          className="border-slate-800/90 bg-linear-to-br from-[#0d1f40] to-[#0a1633] text-white shadow-[0_0_0_1px_rgba(15,23,42,0.6),inset_0_1px_0_rgba(148,163,184,0.08)]">
          <CardContent className="grid min-h-28 grid-cols-[46px_minmax(0,1fr)] items-start gap-3 px-5 pb-4 pt-5 xl:min-h-0 xl:grid-cols-[34px_minmax(0,1fr)] xl:items-center xl:gap-2.5 xl:px-3 xl:py-2">
            <div
              className={`mt-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl xl:mt-0 xl:h-8 xl:w-8 ${item.glow}`}>
              <Icon className="h-4 w-4" />
            </div>
            <div className="flex min-h-20 min-w-0 flex-col xl:min-h-0">
              <p className="truncate text-[13px] leading-tight text-slate-100 xl:text-xs">
                {item.label}
              </p>
              <h3 className="mt-1 text-[34px] font-black leading-none text-white xl:mt-0.5 xl:text-xl">
                {item.value}
              </h3>
              <p
                className={`mt-auto truncate pt-1.5 text-[12px] leading-snug xl:pt-0 xl:text-[11px] ${item.helperClass}`}>
                {item.helper}
              </p>
            </div>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

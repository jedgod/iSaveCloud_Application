'use client';

import type {DeviceAuditLog} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceAuditTimelineProps = {
  logs: DeviceAuditLog[];
};

export function DeviceAuditTimeline({logs}: DeviceAuditTimelineProps) {
  const {t} = useI18n();
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">{t('web.deviceAuditTimeline.auditTimeline')}</h3>
      <div className="mt-3 space-y-2">
        {logs.length === 0 ? (
          <p className="text-sm text-slate-400">{t('web.deviceAuditTimeline.noAuditEventsYet')}</p>
        ) : (
          logs.map(log => (
            <div
              key={log.id}
              className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <p className="text-xs text-slate-400">
                {new Date(log.createdAt).toLocaleString()}
              </p>
              <p className="text-sm font-medium text-slate-200">{log.action}</p>
              <p className="text-xs text-slate-400">{t('web.deviceAuditTimeline.severity')} {log.severity}</p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

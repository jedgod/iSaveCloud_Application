'use client';

import type {DeviceHeartbeat} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceHeartbeatCardProps = {
  heartbeat?: DeviceHeartbeat;
};

export function DeviceHeartbeatCard({heartbeat}: DeviceHeartbeatCardProps) {
  const {t} = useI18n();
  if (!heartbeat) {
    return (
      <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <h3 className="text-sm font-semibold text-slate-200">{t('web.deviceHeartbeatCard.heartbeat')}</h3>
        <p className="mt-2 text-sm text-slate-400">
          {t('web.deviceHeartbeatCard.noHeartbeatReceivedYet')}
        </p>
      </article>
    );
  }

  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">{t('web.deviceHeartbeatCard.heartbeat')}</h3>
      <div className="mt-2 space-y-1 text-sm text-slate-300">
        <p>{t('web.deviceHeartbeatCard.battery')} {heartbeat.battery ?? '-'}%</p>
        <p>{t('web.deviceHeartbeatCard.network')} {heartbeat.network ?? 'Unknown'}</p>
        <p>{t('web.deviceHeartbeatCard.charging')} {heartbeat.charging ? t('web.profile.yes') : t('web.profile.no')}</p>
        <p>{t('web.deviceHeartbeatCard.rooted')} {heartbeat.rooted ? t('web.profile.yes') : t('web.profile.no')}</p>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {t('web.deviceHeartbeatCard.updated')} {new Date(heartbeat.createdAt).toLocaleString()}
      </p>
    </article>
  );
}

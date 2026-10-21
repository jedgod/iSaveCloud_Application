'use client';

import type {Device, DeviceHeartbeat} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceAgentHealthProps = {
  device: Device;
  heartbeat?: DeviceHeartbeat;
};

export function DeviceAgentHealth({device, heartbeat}: DeviceAgentHealthProps) {
  const {t} = useI18n();
  const healthy = device.status === 'ONLINE' && Boolean(heartbeat);

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">{t('web.deviceAgentHealth.agentHealth')}</h3>
      <p className="mt-2 text-sm text-slate-300">
        {t('web.registerDevice.status')}{' '}
        <span className={healthy ? 'text-emerald-300' : 'text-amber-300'}>
          {healthy ? t('web.deviceAgentHealth.healthy') : t('web.deviceAgentHealth.degraded')}
        </span>
      </p>
      <p className="mt-1 text-xs text-slate-500">
        {t('web.deviceAgentHealth.deviceStatus')} {device.status}
      </p>
      <p className="text-xs text-slate-500">
        {t('web.deviceAgentHealth.lastHeartbeat')}{' '}
        {heartbeat
          ? new Date(heartbeat.createdAt).toLocaleString()
          : t('web.deviceAgentHealth.notReceived')}
      </p>
    </section>
  );
}

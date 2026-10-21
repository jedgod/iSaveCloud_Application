'use client';

import type {DeviceHeartbeat} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceLocationMapProps = {
  heartbeat?: DeviceHeartbeat;
};

export function DeviceLocationMap({heartbeat}: DeviceLocationMapProps) {
  const {t} = useI18n();
  const lat = heartbeat?.gps?.lat;
  const lng = heartbeat?.gps?.lng;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">{t('web.devices.location')}</h3>
      <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm text-slate-300">
        {typeof lat === 'number' && typeof lng === 'number'
          ? `Last known coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`
          : t('web.deviceLocationMap.noGpsDataAvailableFrom')}
      </div>
    </section>
  );
}

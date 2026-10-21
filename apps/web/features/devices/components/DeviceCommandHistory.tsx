'use client';

import type {DeviceCommand} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceCommandHistoryProps = {
  commands: DeviceCommand[];
};

export function DeviceCommandHistory({commands}: DeviceCommandHistoryProps) {
  const {t} = useI18n();
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">{t('web.deviceCommandHistory.commandHistory')}</h3>
      <div className="mt-3 space-y-2">
        {commands.length === 0 ? (
          <p className="text-sm text-slate-400">{t('web.deviceCommandHistory.noCommandsIssuedYet')}</p>
        ) : (
          commands.map(command => (
            <div
              key={command.id}
              className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <p className="text-xs text-slate-400">
                {new Date(command.issuedAt).toLocaleString()}
              </p>
              <p className="text-sm font-medium text-slate-200">
                {command.command}
              </p>
              <p className="text-xs text-slate-400">{t('web.registerDevice.status')} {command.status}</p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

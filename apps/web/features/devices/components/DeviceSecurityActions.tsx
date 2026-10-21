'use client';

import {Button} from '@/components/ui/button';
import type {Device, DeviceCommandType} from '../types/device.types';
import {useI18n} from '@/components/i18n-provider';

type DeviceSecurityActionsProps = {
  device: Device;
  onCommand: (command: DeviceCommandType) => void;
  onToggleMonitoring: (enabled: boolean) => void;
  onToggleWipeProtection: (enabled: boolean) => void;
};

export function DeviceSecurityActions({
  device,
  onCommand,
  onToggleMonitoring,
  onToggleWipeProtection,
}: DeviceSecurityActionsProps) {
  const {t} = useI18n();
  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
      <p className="text-sm font-semibold text-slate-300">{t('web.deviceSecurityActions.securityActions')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('SYNC_NOW')}>
          {t('web.deviceSecurityActions.syncNow')}
        </Button>
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('REMOTE_LOCK')}>
          {t('web.deviceSecurityActions.remoteLock')}
        </Button>
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('GENERATE_REPORT')}>
          {t('web.deviceSecurityActions.generateReport')}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="default"
          variant="secondary"
          onClick={() => onToggleWipeProtection(!device.wipeProtectionEnabled)}>
          {device.wipeProtectionEnabled ? t('web.deviceSecurityActions.allowWipe') : t('web.deviceSecurityActions.preventWipe')}
        </Button>
        <Button
          size="default"
          variant="secondary"
          onClick={() => onToggleMonitoring(!device.monitoringEnabled)}>
          {device.monitoringEnabled
            ? t('web.deviceSecurityActions.disableMonitoring')
            : t('web.deviceSecurityActions.enableMonitoring')}
        </Button>
      </div>
    </div>
  );
}

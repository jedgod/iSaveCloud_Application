import {Button} from '@/components/ui/button';
import type {Device, DeviceCommandType} from '../types/device.types';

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
  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
      <p className="text-sm font-semibold text-slate-300">Security Actions</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('SYNC_NOW')}>
          Sync Now
        </Button>
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('REMOTE_LOCK')}>
          Remote Lock
        </Button>
        <Button
          size="default"
          variant="outline"
          onClick={() => onCommand('GENERATE_REPORT')}>
          Generate Report
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="default"
          variant="secondary"
          onClick={() => onToggleWipeProtection(!device.wipeProtectionEnabled)}>
          {device.wipeProtectionEnabled ? 'Allow Wipe' : 'Prevent Wipe'}
        </Button>
        <Button
          size="default"
          variant="secondary"
          onClick={() => onToggleMonitoring(!device.monitoringEnabled)}>
          {device.monitoringEnabled
            ? 'Disable Monitoring'
            : 'Enable Monitoring'}
        </Button>
      </div>
    </div>
  );
}

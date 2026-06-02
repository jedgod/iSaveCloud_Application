'use client';

import {Button} from '@/components/ui/button';
import type {Device, DeviceCommandType} from '../types/device.types';
import {DeviceSecurityActions} from './DeviceSecurityActions';

type DeviceDetailsDrawerProps = {
  open: boolean;
  device: Device | null;
  onClose: () => void;
  onCommand: (command: DeviceCommandType) => Promise<void> | void;
  onToggleMonitoring: (enabled: boolean) => Promise<void> | void;
  onToggleWipeProtection: (enabled: boolean) => Promise<void> | void;
};

export function DeviceDetailsDrawer({
  open,
  device,
  onClose,
  onCommand,
  onToggleMonitoring,
  onToggleWipeProtection,
}: DeviceDetailsDrawerProps) {
  if (!open || !device) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/50"
      onClick={onClose}>
      <aside
        className="h-full w-full max-w-xl overflow-y-auto border-l border-slate-700 bg-slate-900 p-5"
        onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-xl font-semibold text-white">{device.name}</h3>
            <p className="mt-1 text-sm text-slate-400">
              {device.type} • {device.status}
            </p>
          </div>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="mt-5 grid gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
          <p>
            <span className="text-slate-400">Model:</span> {device.model || '-'}
          </p>
          <p>
            <span className="text-slate-400">Serial:</span>{' '}
            {device.serialNumber || '-'}
          </p>
          <p>
            <span className="text-slate-400">IMEI:</span> {device.imei || '-'}
          </p>
          <p>
            <span className="text-slate-400">Storage:</span>{' '}
            {device.storageUsedGb} / {device.storageTotalGb} GB
          </p>
          <p>
            <span className="text-slate-400">Last Sync:</span>{' '}
            {device.lastSyncAt || 'Never'}
          </p>
          <p>
            <span className="text-slate-400">Location:</span>{' '}
            {device.location || 'Unknown'}
          </p>
        </div>

        <div className="mt-4">
          <DeviceSecurityActions
            device={device}
            onCommand={onCommand}
            onToggleMonitoring={onToggleMonitoring}
            onToggleWipeProtection={onToggleWipeProtection}
          />
        </div>
      </aside>
    </div>
  );
}

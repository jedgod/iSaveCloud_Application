import type {Device} from '../types/device.types';

type DeviceSecurityStatusProps = {
  device: Device;
};

export function DeviceSecurityStatus({device}: DeviceSecurityStatusProps) {
  const items = [
    ['Wipe Protection', device.wipeProtectionEnabled],
    ['Factory Reset Protection', device.factoryResetProtectionEnabled],
    ['Remote Lock', device.remoteLockEnabled],
    ['Monitoring', device.monitoringEnabled],
  ] as const;

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">Security Status</h3>
      <div className="mt-3 grid gap-2">
        {items.map(([label, enabled]) => (
          <div
            key={label}
            className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 p-2 text-sm">
            <span className="text-slate-300">{label}</span>
            <span className={enabled ? 'text-emerald-300' : 'text-amber-300'}>
              {enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

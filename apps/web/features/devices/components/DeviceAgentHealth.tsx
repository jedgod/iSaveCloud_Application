import type {Device, DeviceHeartbeat} from '../types/device.types';

type DeviceAgentHealthProps = {
  device: Device;
  heartbeat?: DeviceHeartbeat;
};

export function DeviceAgentHealth({device, heartbeat}: DeviceAgentHealthProps) {
  const healthy = device.status === 'ONLINE' && Boolean(heartbeat);

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">Agent Health</h3>
      <p className="mt-2 text-sm text-slate-300">
        Status:{' '}
        <span className={healthy ? 'text-emerald-300' : 'text-amber-300'}>
          {healthy ? 'Healthy' : 'Degraded'}
        </span>
      </p>
      <p className="mt-1 text-xs text-slate-500">
        Device status: {device.status}
      </p>
      <p className="text-xs text-slate-500">
        Last heartbeat:{' '}
        {heartbeat
          ? new Date(heartbeat.createdAt).toLocaleString()
          : 'Not received'}
      </p>
    </section>
  );
}

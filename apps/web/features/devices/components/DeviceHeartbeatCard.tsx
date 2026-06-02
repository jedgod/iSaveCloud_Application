import type {DeviceHeartbeat} from '../types/device.types';

type DeviceHeartbeatCardProps = {
  heartbeat?: DeviceHeartbeat;
};

export function DeviceHeartbeatCard({heartbeat}: DeviceHeartbeatCardProps) {
  if (!heartbeat) {
    return (
      <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <h3 className="text-sm font-semibold text-slate-200">Heartbeat</h3>
        <p className="mt-2 text-sm text-slate-400">
          No heartbeat received yet.
        </p>
      </article>
    );
  }

  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">Heartbeat</h3>
      <div className="mt-2 space-y-1 text-sm text-slate-300">
        <p>Battery: {heartbeat.battery ?? '-'}%</p>
        <p>Network: {heartbeat.network ?? 'Unknown'}</p>
        <p>Charging: {heartbeat.charging ? 'Yes' : 'No'}</p>
        <p>Rooted: {heartbeat.rooted ? 'Yes' : 'No'}</p>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Updated {new Date(heartbeat.createdAt).toLocaleString()}
      </p>
    </article>
  );
}

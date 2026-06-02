import type {DeviceCommand} from '../types/device.types';

type DeviceCommandHistoryProps = {
  commands: DeviceCommand[];
};

export function DeviceCommandHistory({commands}: DeviceCommandHistoryProps) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-semibold text-slate-200">Command History</h3>
      <div className="mt-3 space-y-2">
        {commands.length === 0 ? (
          <p className="text-sm text-slate-400">No commands issued yet.</p>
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
              <p className="text-xs text-slate-400">Status: {command.status}</p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

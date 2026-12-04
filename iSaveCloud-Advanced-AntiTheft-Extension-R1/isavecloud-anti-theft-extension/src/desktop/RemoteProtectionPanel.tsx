import React, { useState } from 'react';
import { RemoteAction, RemoteActionResponse, RemoteProtectionApi } from './remote-protection.api';

type DeviceCapabilities = {
  id: string;
  displayName: string;
  platform: 'APPLE' | 'ANDROID';
  ownership: 'PERSONAL_BYOD' | 'CORPORATE_OWNED';
  supervised: boolean;
  enrollmentMode: string;
  canLock: boolean;
  canLostMode: boolean;
  canLocate: boolean;
  canAlarm: boolean;
  canResetHarden: boolean;
  canErase: boolean;
};

export function RemoteProtectionPanel({
  device,
  api,
  onRequested,
}: {
  device: DeviceCapabilities;
  api: RemoteProtectionApi;
  onRequested?: (result: RemoteActionResponse) => void;
}) {
  const [reason, setReason] = useState('Device reported missing by its registered owner');
  const [busy, setBusy] = useState<RemoteAction | null>(null);
  const [message, setMessage] = useState('');
  const [erasePhrase, setErasePhrase] = useState('');

  const actions: Array<{ action: RemoteAction; label: string; allowed: boolean; warning?: string }> = [
    { action: 'LOCK', label: 'Remote lock', allowed: device.canLock },
    { action: 'ENABLE_LOST_MODE', label: 'Activate Lost Mode', allowed: device.canLostMode },
    { action: 'REQUEST_LOCATION', label: 'Request location', allowed: device.canLocate },
    { action: 'PLAY_ALARM', label: 'Play alarm', allowed: device.canAlarm },
    { action: 'APPLY_RESET_HARDENING', label: 'Apply reset protection', allowed: device.canResetHarden },
    { action: 'ERASE_DEVICE', label: 'Request device erase', allowed: device.canErase, warning: 'Destructive. Requires a second authorized administrator.' },
  ];

  async function submit(action: RemoteAction) {
    if (!reason.trim()) return setMessage('Enter a reason for the audit record.');
    if (action === 'ERASE_DEVICE' && erasePhrase !== 'ERASE COMPANY DEVICE') {
      return setMessage('Type ERASE COMPANY DEVICE to request erase approval.');
    }
    setBusy(action);
    setMessage('');
    try {
      const result = await api.requestAction({
        deviceId: device.id,
        action,
        reason: reason.trim(),
        idempotencyKey: `${device.id}:${action}:${crypto.randomUUID()}`,
        confirmationPhrase: action === 'ERASE_DEVICE' ? erasePhrase : undefined,
      });
      setMessage(`Request recorded: ${result.status}. This does not mean the device has executed it.`);
      onRequested?.(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The request could not be submitted.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="remote-protection-heading" className="rounded-xl border p-5">
      <header className="mb-4">
        <h2 id="remote-protection-heading" className="text-lg font-semibold">Remote protection</h2>
        <p className="text-sm text-muted-foreground">
          {device.displayName} · {device.platform} · {device.ownership.replace('_', ' ')}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Actions are shown only when the server reports the device capability. Final authorization is enforced by the MDM backend.
        </p>
      </header>

      <label className="mb-3 block text-sm">
        Reason for action
        <textarea className="mt-1 w-full rounded-md border p-2" value={reason} onChange={(e: { target: { value: string } }) => setReason(e.target.value)} rows={2} />
      </label>

      <div className="grid gap-2 sm:grid-cols-2">
        {actions.filter((item) => item.allowed).map((item) => (
          <button
            key={item.action}
            type="button"
            disabled={busy !== null}
            onClick={() => void submit(item.action)}
            className="rounded-lg border p-3 text-left hover:bg-muted disabled:opacity-50"
          >
            <span className="block font-medium">{busy === item.action ? 'Submitting…' : item.label}</span>
            {item.warning && <span className="mt-1 block text-xs text-amber-700">{item.warning}</span>}
          </button>
        ))}
      </div>

      {device.canErase && (
        <label className="mt-4 block text-sm">
          Erase request confirmation
          <input className="mt-1 w-full rounded-md border p-2" value={erasePhrase} onChange={(e: { target: { value: string } }) => setErasePhrase(e.target.value)} placeholder="Type ERASE COMPANY DEVICE" />
        </label>
      )}

      {message && <p role="status" aria-live="polite" className="mt-4 rounded-md bg-muted p-3 text-sm">{message}</p>}
    </section>
  );
}

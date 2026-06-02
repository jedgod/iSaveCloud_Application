'use client';

import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {DeviceType, RegisterDevicePayload} from '../types/device.types';

type RegisterDeviceModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: RegisterDevicePayload) => Promise<void> | void;
};

const DEVICE_TYPES: DeviceType[] = [
  'PHONE',
  'TABLET',
  'LAPTOP',
  'DESKTOP',
  'OTHER',
];

const INITIAL_STATE: RegisterDevicePayload = {
  name: '',
  type: 'PHONE',
  model: '',
  serialNumber: '',
  imei: '',
  storageTotalGb: 128,
};

export function RegisterDeviceModal({
  open,
  onOpenChange,
  onSubmit,
}: RegisterDeviceModalProps) {
  const [form, setForm] = useState<RegisterDevicePayload>(INITIAL_STATE);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-5">
        <h3 className="text-lg font-semibold text-white">
          Register New Device
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          Add device identity and security metadata.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Input
            className="border-slate-700 bg-slate-950 text-white"
            placeholder="Device Name"
            value={form.name}
            onChange={e => setForm(prev => ({...prev, name: e.target.value}))}
          />
          <select
            value={form.type}
            onChange={e =>
              setForm(prev => ({...prev, type: e.target.value as DeviceType}))
            }
            className="h-10 rounded-md border border-slate-700 bg-slate-950 px-3 text-sm text-white">
            {DEVICE_TYPES.map(type => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <Input
            className="border-slate-700 bg-slate-950 text-white"
            placeholder="Model"
            value={form.model ?? ''}
            onChange={e => setForm(prev => ({...prev, model: e.target.value}))}
          />
          <Input
            className="border-slate-700 bg-slate-950 text-white"
            placeholder="Serial Number"
            value={form.serialNumber ?? ''}
            onChange={e =>
              setForm(prev => ({...prev, serialNumber: e.target.value}))
            }
          />
          <Input
            className="border-slate-700 bg-slate-950 text-white"
            placeholder="IMEI"
            value={form.imei ?? ''}
            onChange={e => setForm(prev => ({...prev, imei: e.target.value}))}
          />
          <Input
            className="border-slate-700 bg-slate-950 text-white"
            placeholder="Storage Total (GB)"
            type="number"
            min={1}
            value={form.storageTotalGb ?? 128}
            onChange={e =>
              setForm(prev => ({
                ...prev,
                storageTotalGb: Number(e.target.value || 128),
              }))
            }
          />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={async () => {
              if (!form.name.trim()) {
                return;
              }
              await onSubmit({
                ...form,
                name: form.name.trim(),
                model: form.model?.trim() || undefined,
                serialNumber: form.serialNumber?.trim() || undefined,
                imei: form.imei?.trim() || undefined,
              });
              setForm(INITIAL_STATE);
              onOpenChange(false);
            }}>
            Register
          </Button>
        </div>
      </div>
    </div>
  );
}

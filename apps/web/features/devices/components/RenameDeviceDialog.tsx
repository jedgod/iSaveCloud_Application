'use client';

import {useEffect, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {Device} from '../types/device.types';

type RenameDeviceDialogProps = {
  open: boolean;
  device: Device | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (name: string) => Promise<void> | void;
};

export function RenameDeviceDialog({
  open,
  device,
  onOpenChange,
  onSubmit,
}: RenameDeviceDialogProps) {
  const [name, setName] = useState('');

  useEffect(() => {
    setName(device?.name ?? '');
  }, [device]);

  if (!open || !device) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5">
        <h3 className="text-lg font-semibold text-white">Rename Device</h3>
        <p className="mt-1 text-sm text-slate-400">
          Update device display name.
        </p>
        <Input
          className="mt-4 border-slate-700 bg-slate-950 text-white"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Enter a new name"
        />
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={async () => {
              if (!name.trim()) {
                return;
              }
              await onSubmit(name.trim());
              onOpenChange(false);
            }}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

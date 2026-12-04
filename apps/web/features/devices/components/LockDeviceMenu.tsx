'use client';

import {Loader2, Lock, X} from 'lucide-react';
import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {useI18n} from '@/components/i18n-provider';
import {describeCommandError, sendDeviceCommand} from '@/features/protection/device-command';
import {toast} from 'sonner';

export function LockDeviceMenu({
  deviceId,
  deviceName,
  open,
  onOpenChange,
  onLocked,
}: {
  deviceId: string;
  deviceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLocked?: () => void;
}) {
  const {t} = useI18n();
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  async function lockNow() {
    setLoading(true);
    try {
      await sendDeviceCommand(deviceId, 'REMOTE_LOCK', 'Lock requested from My Devices');
      toast.success(`Lock requested for ${deviceName}. It will run when the verified device checks in.`);
      onLocked?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6 backdrop-blur-sm">
      <section role="dialog" aria-modal="true" aria-labelledby="remote-lock-title" className="w-full max-w-xl rounded-2xl border border-slate-800 bg-[#071426] p-6 text-white shadow-2xl">
        <header className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-cyan-300">{t('web.lockDeviceMenu.remoteLock')}</p>
            <h2 id="remote-lock-title" className="mt-1 text-2xl font-black">{deviceName}</h2>
          </div>
          <Button size="icon" variant="outline" aria-label="Close" onClick={() => onOpenChange(false)}><X className="h-5 w-5" /></Button>
        </header>
        <p className="mt-4 text-sm text-slate-300">This sends a secure lock request to a verified Android device. The request is not confirmation that the phone has locked; its signed device receipt updates the status.</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="outline" disabled={loading} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={loading} onClick={lockNow} className="bg-red-600 hover:bg-red-500">
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
            {loading ? t('m.deviceListScreen.working') : t('web.lockDeviceMenu.instantLockNow')}
          </Button>
        </div>
      </section>
    </div>
  );
}

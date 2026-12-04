'use client';

import {DeviceImage, deviceCategory} from '@/components/device-image';
import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  Lock,
  MapPin,
  Shield,
  Watch,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {LocateDeviceMenu} from '@/features/devices/components/LocateDeviceMenu';
import {LockDeviceMenu} from '@/features/devices/components/LockDeviceMenu';
import {DeviceMoreMenu} from '@/features/devices/components/DeviceMoreMenu';
import {LostModeMenu} from '@/features/recovery/components/LostModeMenu';
import {useI18n} from '@/components/i18n-provider';

type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'LOCKED';

export type DeviceListItem = {
  id: string;
  name: string;
  type: 'phone' | 'laptop' | 'watch' | 'tablet' | 'earbuds';
  model: string;
  os: string;
  imei: string;
  status: DeviceStatus;
  lastSeen: string;
  location: string;
  battery?: number | null;
  primary?: boolean;
  activeRecoveryCaseId?: string;
  action: 'Lost Mode' | 'Backup' | 'Recovery' | 'Play Sound';
};

export default function DeviceListPanel({
  devices,
  pageStart,
  pageEnd,
  total,
  currentPage,
  totalPages,
  onPrevPage,
  onNextPage,
  onSetPage,
  onLocate,
  onToggleLock,
  onMainAction,
  onRefreshDevices,
  onEnsureRecoveryCase,
}: {
  devices: DeviceListItem[];
  pageStart: number;
  pageEnd: number;
  total: number;
  currentPage: number;
  totalPages: number;
  onPrevPage: () => void;
  onNextPage: () => void;
  onSetPage: (page: number) => void;
  onLocate: (id: string) => void;
  onToggleLock: (id: string) => void;
  onMainAction: (id: string, action: DeviceListItem['action']) => void;
  onRefreshDevices?: () => void;
  onEnsureRecoveryCase?: (deviceId: string) => Promise<string | undefined>;
}) {
  const {t} = useI18n();
  return (
    <section className="overflow-x-auto overflow-y-visible rounded-2xl border border-slate-800 bg-slate-950/30">
      <div className="w-max min-w-260 space-y-2 p-2">
        {devices.map(device => (
          <DeviceRow
            key={device.id}
            device={device}
            onLocate={onLocate}
            onToggleLock={onToggleLock}
            onMainAction={onMainAction}
            onRefreshDevices={onRefreshDevices}
            onEnsureRecoveryCase={onEnsureRecoveryCase}
          />
        ))}
      </div>

      <div className="flex items-center justify-between border-t border-slate-800 px-5 py-3 text-sm text-slate-500">
        <span>
          {total === 0
            ? t('web.deviceListPanel.showing0Devices')
            : `Showing ${pageStart} to ${pageEnd} of ${total} devices`}
        </span>

        <div className="flex items-center gap-3">
          <Button
            size="icon"
            variant="outline"
            className="h-9 w-9 border-slate-800 bg-slate-950/60 text-slate-600"
            onClick={onPrevPage}
            disabled={currentPage === 1}>
            <ChevronLeft className="h-4 w-4" />
          </Button>

          {Array.from({length: totalPages}, (_, index) => index + 1).map(
            page => (
              <Button
                key={page}
                variant={page === currentPage ? 'default' : 'ghost'}
                className={
                  page === currentPage
                    ? 'h-9 w-9 bg-blue-600 p-0 text-white hover:bg-blue-500'
                    : 'h-9 w-9 p-0 text-slate-400 hover:bg-slate-900'
                }
                onClick={() => onSetPage(page)}>
                {page}
              </Button>
            ),
          )}

          <Button
            size="icon"
            variant="outline"
            className="h-9 w-9 border-slate-800 bg-slate-950/60 text-slate-600"
            onClick={onNextPage}
            disabled={currentPage === totalPages || total === 0}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </section>
  );
}

function DeviceRow({
  device,
  onLocate,
  onToggleLock: _onToggleLock,
  onMainAction,
  onRefreshDevices,
  onEnsureRecoveryCase,
}: {
  device: DeviceListItem;
  onLocate: (id: string) => void;
  onToggleLock: (id: string) => void;
  onMainAction: (id: string, action: DeviceListItem['action']) => void;
  onRefreshDevices?: () => void;
  onEnsureRecoveryCase?: (deviceId: string) => Promise<string | undefined>;
}) {
  const {t} = useI18n();
  const [locateOpen, setLocateOpen] = React.useState(false);
  const [lockOpen, setLockOpen] = React.useState(false);
  const [lostModeOpen, setLostModeOpen] = React.useState(false);
  const [recoveryCaseId, setRecoveryCaseId] = React.useState<
    string | undefined
  >(device.activeRecoveryCaseId);

  React.useEffect(() => {
    setRecoveryCaseId(device.activeRecoveryCaseId);
  }, [device.activeRecoveryCaseId]);

  const imageType: Parameters<typeof DeviceArt>[0]["type"] =
    device.type === 'laptop'
      ? 'laptop-blue'
      : device.type === 'watch'
      ? 'watch-black'
      : device.type === 'tablet'
      ? 'tablet-purple'
      : device.type === 'earbuds'
      ? 'airpods'
      : device.status === 'LOCKED'
      ? 'phone-purple'
      : 'phone-orange';

  const statusTone =
    device.status === 'ONLINE'
      ? 'green'
      : device.status === 'LOCKED'
      ? 'red'
      : 'orange';

  const identifierLabel = device.type === 'phone' ? 'IMEI' : 'Serial';
  const identifier = device.imei;
  const osLine = `${device.os} • ${device.model}`;
  const lockLabel = 'Lock';

  return (
    <article className="grid min-h-30 grid-cols-[88px_330px_250px_1px_360px] items-center gap-4 rounded-xl border border-slate-800 bg-[#0b1a2d]/90 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
      <div className="flex w-22 items-center">
        <DeviceImage deviceId={device.id} category={deviceCategory(device.type, device.os)} className="h-20 w-20 object-contain" />
      </div>

      <div className="w-82.5 pr-4">
        <div className="flex items-center gap-2">
          <h3 className="max-w-52.5 truncate text-xl font-black text-white">
            {device.name}
          </h3>
          {device.primary && (
            <Badge className="shrink-0 border border-blue-400/50 bg-blue-600/30 text-blue-200">
              {t('web.deviceListPanel.primary')}
            </Badge>
          )}
        </div>

        <p className="mt-3 truncate text-sm text-slate-300">
          {identifierLabel}: {identifier}
        </p>
        <p className="mt-2 truncate text-sm text-slate-300">{osLine}</p>
      </div>

      <div className="w-62.5 pr-4">
        <DeviceTelemetry
          device={{
            status: device.status,
            statusTone,
            lastSeen: device.lastSeen,
            location: device.location,
            battery: device.battery,
          }}
        />
      </div>

      <div className="h-20 w-px bg-slate-800" />

      <div className="relative z-10 flex items-center justify-end gap-5">
        <ActionButton
          icon={MapPin}
          label={t('web.deviceListPanel.locate')}
          tone="blue"
          onClick={() => {
            onLocate(device.id);
            setLocateOpen(true);
          }}
        />

        <ActionButton
          icon={Lock}
          label={lockLabel}
          tone="emerald"
          onClick={() => setLockOpen(true)}
        />

        <ActionButton
          icon={Shield}
          label={t('web.deviceListPanel.lostMode')}
          tone="orange"
          onClick={() => {
            const openLostMode = async () => {
              const existingCaseId =
                recoveryCaseId ?? device.activeRecoveryCaseId;
              if (existingCaseId) {
                setLostModeOpen(true);
                return;
              }

              if (!onEnsureRecoveryCase) {
                onMainAction(device.id, 'Lost Mode');
                return;
              }

              const createdCaseId = await onEnsureRecoveryCase(device.id);
              if (createdCaseId) {
                setRecoveryCaseId(createdCaseId);
                setLostModeOpen(true);
              }
            };

            void openLostMode();
          }}
        />

        <ActionButton
          icon={Cloud}
          label={t('web.backendControls.backup')}
          tone="purple"
          onClick={() => onMainAction(device.id, 'Backup')}
        />

        <DeviceMoreMenu device={device} onChanged={onRefreshDevices} />
      </div>

      <LocateDeviceMenu
        deviceId={device.id}
        deviceName={device.name}
        open={locateOpen}
        onOpenChange={setLocateOpen}
      />

      <LockDeviceMenu
        deviceId={device.id}
        deviceName={device.name}
        open={lockOpen}
        onOpenChange={setLockOpen}
        onLocked={() => {
          console.log('Device lock command queued');
        }}
      />

      {recoveryCaseId ? (
        <LostModeMenu
          recoveryCaseId={recoveryCaseId}
          deviceName={device.name}
          open={lostModeOpen}
          onOpenChange={setLostModeOpen}
          onActivated={() => {
            console.log('Lost Mode activated');
          }}
          onStopped={() => {
            console.log('Lost Mode stopped');
          }}
        />
      ) : null}
    </article>
  );
}

function DeviceTelemetry({
  device,
}: {
  device: {
    status: DeviceStatus;
    statusTone: 'green' | 'orange' | 'red' | 'slate';
    lastSeen: string;
    location: string;
    battery: number | null | undefined;
  };
}) {
  const {t} = useI18n();
  const tone =
    device.statusTone === 'green'
      ? 'text-emerald-400'
      : device.statusTone === 'orange'
      ? 'text-orange-400'
      : device.statusTone === 'red'
      ? 'text-red-400'
      : 'text-slate-400';

  const dot =
    device.statusTone === 'green'
      ? 'bg-emerald-400'
      : device.statusTone === 'orange'
      ? 'bg-orange-400'
      : device.statusTone === 'red'
      ? 'bg-red-400'
      : 'bg-slate-400';

  return (
    <div className="space-y-2 text-sm">
      <p className={`flex items-center gap-2 font-bold ${tone}`}>
        <span className={`h-3 w-3 rounded-full ${dot}`} />
        {device.status === 'ONLINE'
          ? t('web.dashboard.online')
          : device.status === 'LOCKED'
          ? t('web.deviceListPanel.locked')
          : t('web.dashboard.offline')}
      </p>

      <p className="truncate text-slate-300">{device.lastSeen}</p>

      <p className="flex items-center gap-2 truncate text-slate-300">
        <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
        <span className="truncate">{device.location}</span>
      </p>

      <p className="truncate text-slate-300">
        <span className="mr-2">🔋</span>
        {device.battery === null || device.battery === undefined
          ? '—'
          : `${device.battery}%`}
      </p>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  tone,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  tone: 'blue' | 'emerald' | 'orange' | 'purple' | 'slate';
  onClick?: () => void;
}) {
  const tones = {
    blue: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    emerald: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    orange: 'bg-orange-500/10 text-orange-400 border-orange-500/20',
    purple: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
    slate: 'bg-slate-800/60 text-slate-300 border-slate-700/60',
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-17.5 flex-col items-center gap-2 text-sm font-medium text-slate-200">
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-xl border ${tones[tone]}`}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function DeviceArt({
  type,
}: {
  type:
    | 'phone-orange'
    | 'laptop-blue'
    | 'watch-black'
    | 'tablet-purple'
    | 'phone-purple'
    | 'airpods';
}) {
  if (type === 'laptop-blue') {
    return (
      <div className="relative flex h-16 w-20 items-end justify-center">
        <div className="h-11 w-16 rounded border border-slate-600 bg-linear-to-br from-blue-900 via-fuchsia-600 to-cyan-400 p-0.5">
          <div className="h-full rounded-sm bg-black/10" />
        </div>
        <div className="absolute top-13 h-1 w-20 rounded-full bg-slate-500" />
      </div>
    );
  }

  if (type === 'watch-black') {
    return (
      <div className="flex h-18 w-14 items-center justify-center">
        <div className="h-15 w-10 rounded-2xl border-[3px] border-slate-500 bg-black p-0.5">
          <div className="flex h-full items-center justify-center rounded-xl border border-orange-500 bg-black">
            <Watch className="h-5 w-5 text-orange-400" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'tablet-purple') {
    return (
      <div className="h-16 w-12 rounded-lg border border-slate-500 bg-slate-950 p-0.5">
        <div className="h-full rounded-md bg-linear-to-br from-purple-950 via-purple-500 to-slate-950" />
      </div>
    );
  }

  if (type === 'phone-purple') {
    return (
      <div className="h-16 w-11 rounded-lg border border-slate-500 bg-slate-950 p-0.5">
        <div className="h-full rounded-md bg-linear-to-br from-slate-900 via-purple-500 to-black" />
      </div>
    );
  }

  if (type === 'airpods') {
    return (
      <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-slate-950/40">
        <div className="relative h-9 w-12 rounded-2xl bg-white shadow-lg">
          <div className="absolute -top-3 left-1.5 h-6 w-4.5 rounded-full bg-white" />
          <div className="absolute -top-3 right-1.5 h-6 w-4.5 rounded-full bg-white" />
        </div>
      </div>
    );
  }

  return (
    <div className="h-16 w-11 rounded-lg border border-slate-500 bg-slate-950 p-0.5">
      <div className="h-full rounded-md bg-linear-to-b from-slate-200 via-slate-900 to-orange-500" />
    </div>
  );
}

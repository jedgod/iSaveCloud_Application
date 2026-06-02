'use client';
/* eslint-disable @typescript-eslint/no-unused-vars */

import React, {useEffect, useMemo, useRef, useState} from 'react';
import type * as Leaflet from 'leaflet';
import {
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cloud,
  Download,
  EllipsisVertical,
  Headphones,
  Laptop,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Smartphone,
  Tablet,
  Volume2,
  Watch,
} from 'lucide-react';

import {AppShell} from '@/components/app-shell';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import DeviceListPanel from '@/app/devices/components/DeviceListPanel';
import {deviceApi} from '@/features/devices/services/device.api';
import {backupApi} from '@/features/backups/services/backup.api';
import {recoveryApi} from '@/features/recovery/services/recovery.api';
import {getCurrentUserId} from '@/features/devices/services/device-api-client';
import {LastKnownLocationsPanel} from '@/features/devices/components/LastKnownLocationsPanel';

type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'LOCKED';
type DeviceType = 'phone' | 'laptop' | 'watch' | 'tablet' | 'earbuds';

type Device = {
  id: string;
  name: string;
  type: DeviceType;
  model: string;
  os: string;
  imei: string;
  status: DeviceStatus;
  lastSeen: string;
  location: string;
  battery: number | null;
  activeRecoveryCaseId?: string;
  action: 'Lost Mode' | 'Backup' | 'Recovery' | 'Play Sound';
  primary?: boolean;
  lat: number;
  lng: number;
};

const initialDevices: Device[] = [
  {
    id: '1',
    name: 'iPhone 14 Pro Max',
    type: 'phone',
    model: 'A2894',
    os: 'iOS 17.4.1',
    imei: '358604012345678',
    status: 'ONLINE',
    lastSeen: '2 min ago',
    location: 'San Francisco, CA, USA',
    battery: 83,
    action: 'Lost Mode',
    primary: true,
    lat: 37.7749,
    lng: -122.4194,
  },
  {
    id: '2',
    name: 'MacBook Pro 16"',
    type: 'laptop',
    model: 'M2 Pro',
    os: 'macOS 14.3',
    imei: 'C02Z12345ML7',
    status: 'OFFLINE',
    lastSeen: '12 hours ago',
    location: 'San Francisco, CA, USA',
    battery: null,
    action: 'Backup',
    lat: 37.7848,
    lng: -122.4097,
  },
  {
    id: '3',
    name: 'Apple Watch Ultra 2',
    type: 'watch',
    model: 'Ultra 2',
    os: 'watchOS 10.4',
    imei: 'G9H2X3Y4Z5',
    status: 'ONLINE',
    lastSeen: '15 min ago',
    location: 'San Francisco, CA, USA',
    battery: 67,
    action: 'Lost Mode',
    lat: 37.7687,
    lng: -122.4292,
  },
  {
    id: '4',
    name: 'iPad Air (5th Gen)',
    type: 'tablet',
    model: '5th Gen',
    os: 'iPadOS 17.4',
    imei: 'DMPX23X4Q16R',
    status: 'OFFLINE',
    lastSeen: '1 day ago',
    location: 'Oakland, CA',
    battery: 34,
    action: 'Backup',
    lat: 37.8044,
    lng: -122.2712,
  },
  {
    id: '5',
    name: 'iPhone 12',
    type: 'phone',
    model: 'A2172',
    os: 'iOS 16.7.7',
    imei: '353049112233445',
    status: 'LOCKED',
    lastSeen: '3 days ago',
    location: 'Los Angeles, CA',
    battery: 22,
    action: 'Recovery',
    lat: 34.0522,
    lng: -118.2437,
  },
  {
    id: '6',
    name: 'AirPods Pro (2nd Gen)',
    type: 'earbuds',
    model: '6A300',
    os: 'Firmware 6A300',
    imei: 'H3XF2Y9L00P',
    status: 'ONLINE',
    lastSeen: '3 min ago',
    location: 'San Francisco, CA, USA',
    battery: 100,
    action: 'Play Sound',
    lat: 37.7764,
    lng: -122.4171,
  },
];

export default function MyDevicesPage() {
  const [query, setQuery] = useState('');
  const [deviceItems, setDeviceItems] = useState<Device[]>([]);
  const [activeMapDeviceId, setActiveMapDeviceId] = useState(
    initialDevices[0]?.id ?? '',
  );
  const [actionMessage, setActionMessage] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const devicesPerPage = 6;

  const mapApiDevices = (list: any[]): Device[] => {
    const mapType = (rawType: unknown): DeviceType => {
      const value = String(rawType || '').toUpperCase();
      if (value === 'LAPTOP' || value === 'DESKTOP') {
        return 'laptop';
      }
      if (value === 'TABLET') {
        return 'tablet';
      }
      if (value === 'WATCH') {
        return 'watch';
      }
      return 'phone';
    };

    return list.map((item: any, index: number) => ({
      id: String(item.id),
      name: item.name || `Device ${index + 1}`,
      type: mapType(item.type),
      model: item.model || 'Unknown Model',
      os: item.platform || 'Unknown OS',
      imei: item.imei || item.serialNumber || 'N/A',
      status:
        item.status === 'LOCKED'
          ? 'LOCKED'
          : item.status === 'ONLINE'
          ? 'ONLINE'
          : 'OFFLINE',
      lastSeen: item.lastSyncAt
        ? new Date(item.lastSyncAt).toLocaleString()
        : 'Unknown',
      location: item.location || 'Location unavailable',
      battery: null,
      activeRecoveryCaseId: item.activeRecoveryCaseId,
      action: item.status === 'LOCKED' ? 'Recovery' : 'Lost Mode',
      primary: index === 0,
      lat: 37.7749,
      lng: -122.4194,
    }));
  };

  const filtered = deviceItems.filter(d =>
    `${d.name} ${d.model} ${d.os} ${d.status}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / devicesPerPage));
  const currentPageSafe = Math.min(currentPage, totalPages);
  const pageStart =
    filtered.length === 0 ? 0 : (currentPageSafe - 1) * devicesPerPage + 1;
  const pageEnd = Math.min(currentPageSafe * devicesPerPage, filtered.length);
  const visibleDevices = filtered.slice(
    pageStart === 0 ? 0 : pageStart - 1,
    pageEnd,
  );

  useEffect(() => {
    const loadDevices = async () => {
      try {
        const list = await deviceApi.list();
        const mapped = Array.isArray(list) ? mapApiDevices(list) : [];

        setDeviceItems(mapped);
        if (mapped[0]?.id) {
          setActiveMapDeviceId(current => current || mapped[0].id);
        }
      } catch {
        setDeviceItems([]);
        setMessage('Unable to connect to the live device API.');
      }
    };

    void loadDevices();
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [query]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const setMessage = (message: string): void => {
    setActionMessage(message);
    window.setTimeout(() => {
      setActionMessage(current => (current === message ? '' : current));
    }, 2800);
  };

  const handleLocate = (id: string): void => {
    const device = deviceItems.find(item => item.id === id);
    if (!device) {
      return;
    }
    setActiveMapDeviceId(id);
    setMessage(`Locating ${device.name} on the map.`);
  };

  const handleToggleLock = (id: string): void => {
    setDeviceItems(previous =>
      previous.map(device => {
        if (device.id !== id) {
          return device;
        }
        const nextStatus: DeviceStatus =
          device.status === 'LOCKED' ? 'ONLINE' : 'LOCKED';
        return {
          ...device,
          status: nextStatus,
          action:
            nextStatus === 'LOCKED'
              ? 'Recovery'
              : device.action === 'Recovery'
              ? 'Lost Mode'
              : device.action,
        };
      }),
    );

    const target = deviceItems.find(item => item.id === id);
    if (target) {
      setMessage(
        `${target.status === 'LOCKED' ? 'Unlocked' : 'Locked'} ${target.name}.`,
      );
    }
  };

  const handleMainAction = (id: string, action: Device['action']): void => {
    const device = deviceItems.find(item => item.id === id);
    if (!device) {
      return;
    }

    if (action === 'Backup') {
      void backupApi
        .create({
          deviceId: device.id,
          backupType: 'INCREMENTAL',
          encrypted: true,
          reason: 'Quick backup from device row',
        })
        .then(() => {
          setMessage(`Backup queued for ${device.name}.`);
        })
        .catch(error => {
          const message =
            error instanceof Error ? error.message : 'Backup request failed';
          setMessage(message);
        });
      return;
    }

    if (action === 'Lost Mode') {
      setMessage(
        `Open Lost Mode to configure recovery actions for ${device.name}.`,
      );
      return;
    }

    if (action === 'Recovery') {
      setMessage(`Recovery workflow opened for ${device.name}.`);
      return;
    }

    setMessage(`Playing sound on ${device.name}.`);
  };

  const refreshDevices = async (): Promise<void> => {
    try {
      const list = await deviceApi.list();
      const mapped = Array.isArray(list) ? mapApiDevices(list) : [];

      setDeviceItems(mapped);
      setMessage('Device list refreshed.');
    } catch {
      setMessage('Unable to refresh devices right now.');
    }
  };

  const ensureRecoveryCase = async (
    deviceId: string,
  ): Promise<string | undefined> => {
    const existing = deviceItems.find(
      item => item.id === deviceId,
    )?.activeRecoveryCaseId;
    if (existing) {
      return existing;
    }

    try {
      const created = await recoveryApi.reportMissing({
        deviceId,
        type: 'MISSING',
        description: 'Recovery case created from My Devices Lost Mode flow.',
      });
      const newCaseId =
        typeof created?.id === 'string' ? created.id : undefined;

      if (newCaseId) {
        setDeviceItems(previous =>
          previous.map(item =>
            item.id === deviceId
              ? {
                  ...item,
                  activeRecoveryCaseId: newCaseId,
                }
              : item,
          ),
        );
        setMessage('Recovery case created for Lost Mode.');
      }

      return newCaseId;
    } catch {
      setMessage('Unable to create recovery case. Please try again.');
      return undefined;
    }
  };

  const stats = useMemo(
    () => ({
      total: deviceItems.length,
      online: deviceItems.filter(d => d.status === 'ONLINE').length,
      offline: deviceItems.filter(d => d.status === 'OFFLINE').length,
      locked: deviceItems.filter(d => d.status === 'LOCKED').length,
      protected: 4,
      backups: 3,
      lost: 2,
    }),
    [deviceItems],
  );

  return (
    <AppShell
      backgroundClassName="bg-[#071426] text-white"
      contentClassName="mx-auto max-w-[1600px] space-y-7 p-8">
      <main>
        <div className="space-y-6">
          <header className="flex items-start justify-between">
            <div>
              <h1 className="text-3xl font-black">My Devices</h1>
              <p className="mt-1 text-[12.5px] text-slate-300">
                Register, monitor, protect, lock, and recover your trusted
                devices.
              </p>
            </div>

            <div className="flex gap-3">
              <Button
                variant="outline"
                className="h-11 border-slate-700 bg-slate-900/60 px-4 text-[12.5px]">
                <RefreshCw className="mr-2 h-4 w-4" />
                Sync All
              </Button>
              <Button
                variant="outline"
                className="h-11 border-slate-700 bg-slate-900/60 px-4 text-[12.5px]">
                <Download className="mr-2 h-4 w-4" />
                Export
              </Button>
              <Button className="h-11 bg-blue-600 px-4 text-[12.5px] hover:bg-blue-500">
                <Plus className="mr-2 h-4 w-4" />
                Register New Device
              </Button>
            </div>
          </header>

          <section className="grid gap-4 xl:grid-cols-6">
            <Stat
              icon={Smartphone}
              label="Total Devices"
              value={stats.total}
              helper="All registered devices"
            />
            <Stat
              icon={ShieldCheck}
              label="Online"
              value={stats.online}
              helper="Currently online"
              tone="emerald"
            />
            <Stat
              icon={Laptop}
              label="Offline"
              value={stats.offline}
              helper="Not seen recently"
            />
            <Stat
              icon={Lock}
              label="Lost Mode Active"
              value={stats.lost}
              helper="Protection enabled"
              tone="orange"
            />
            <Stat
              icon={Lock}
              label="Locked"
              value={stats.locked}
              helper="Remotely locked"
              tone="red"
            />
            <Stat
              icon={Cloud}
              label="Backup Enabled"
              value={stats.backups}
              helper="Backups available"
              tone="cyan"
            />
          </section>

          <section className="grid gap-4 xl:grid-cols-12">
            <div className="space-y-4 xl:col-span-7">
              <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/70 p-2.5 md:grid-cols-[minmax(0,1fr)_76px_80px_102px_116px] md:items-center">
                <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950 px-4">
                  <Search className="h-5 w-5 text-slate-400" />
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Search by name, model, type, or status..."
                    className="h-10 w-full bg-transparent text-[11px] font-medium leading-tight text-slate-100 outline-none placeholder:font-normal placeholder:text-slate-500"
                  />
                </div>

                <Filter label="All Status" compact boxClass="h-7 px-0.5" />
                <Filter
                  label="All Types"
                  compact
                  textSizeClass="text-[10px]!"
                  boxClass="h-7 px-0.5"
                />
                <Filter
                  label="All Platforms"
                  compact
                  textSizeClass="text-[10px]!"
                  boxClass="h-7 px-0.5"
                />
                <Filter
                  label="Sort: Last Seen"
                  compact
                  textSizeClass="text-[10px]!"
                  boxClass="h-7 px-0.5"
                />
              </div>

              {actionMessage ? (
                <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-[10px] text-cyan-200">
                  {actionMessage}
                </div>
              ) : null}

              <DeviceListPanel
                devices={visibleDevices}
                pageStart={pageStart}
                pageEnd={pageEnd}
                total={filtered.length}
                currentPage={currentPageSafe}
                totalPages={totalPages}
                onPrevPage={() => setCurrentPage(page => Math.max(1, page - 1))}
                onNextPage={() =>
                  setCurrentPage(page => Math.min(totalPages, page + 1))
                }
                onSetPage={setCurrentPage}
                onLocate={handleLocate}
                onToggleLock={handleToggleLock}
                onMainAction={handleMainAction}
                onRefreshDevices={() => {
                  void refreshDevices();
                }}
                onEnsureRecoveryCase={ensureRecoveryCase}
              />
            </div>

            <aside className="space-y-4 xl:col-span-5">
              <LastKnownLocationsPanel />
              <ActivityPanel />
            </aside>
          </section>
        </div>
      </main>
    </AppShell>
  );
}

function Stat({icon: Icon, label, value, helper, tone = 'blue'}: any) {
  const tones: any = {
    blue: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
    emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    orange: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
    red: 'bg-red-500/20 text-red-300 border-red-500/40',
    cyan: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5.5">
      <div
        className={`mb-4 flex h-12 w-12 items-center justify-center rounded-xl border ${tones[tone]}`}>
        <Icon className="h-6 w-6" />
      </div>
      <p className="text-[12.5px] text-slate-300">{label}</p>
      <h3 className="mt-1 text-2xl font-black">{value}</h3>
      <p className="mt-1 text-[11px] text-slate-400">{helper}</p>
    </div>
  );
}

function Filter({
  label,
  compact = false,
  textSizeClass = 'text-[8px]!',
  boxClass,
}: {
  label: string;
  compact?: boolean;
  textSizeClass?: string;
  boxClass?: string;
}) {
  return (
    <div
      className={[
        'w-full whitespace-nowrap rounded-xl border border-slate-800 bg-slate-950 text-center font-medium leading-none! tracking-tight text-slate-100',
        textSizeClass,
        boxClass ?? (compact ? 'h-8 px-1' : 'h-10 px-2'),
      ].join(' ')}>
      {label}
    </div>
  );
}

function DeviceRow({
  device,
  onLocate,
  onToggleLock,
  onMainAction,
  onMore,
}: {
  device: Device;
  onLocate: (id: string) => void;
  onToggleLock: (id: string) => void;
  onMainAction: (id: string, action: Device['action']) => void;
  onMore: (id: string) => void;
}) {
  const imageType =
    device.type === 'laptop'
      ? 'laptop-blue'
      : device.type === 'watch'
      ? 'watch-black'
      : device.type === 'tablet'
      ? 'tablet-purple'
      : device.type === 'earbuds'
      ? 'airpods'
      : 'phone-default';

  const statusTone =
    device.status === 'ONLINE'
      ? 'green'
      : device.status === 'LOCKED'
      ? 'orange'
      : 'slate';

  const thirdAction =
    device.action === 'Backup' ||
    device.action === 'Lost Mode' ||
    device.action === 'Recovery' ||
    device.action === 'Play Sound'
      ? device.action
      : undefined;

  return (
    <article className="grid grid-cols-12 items-center gap-4 rounded-xl border border-slate-800 bg-[#0b1a2d]/90 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
      <div className="col-span-12 flex items-center gap-5 lg:col-span-5">
        <DeviceArt type={imageType} />

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-xl font-black text-white">
              {device.name}
            </h3>
            {device.primary && (
              <Badge className="border border-blue-400/50 bg-blue-600/30 px-2 py-0.5 text-xs text-blue-200">
                PRIMARY
              </Badge>
            )}
          </div>

          <p className="mt-3 text-sm text-slate-300">
            {device.type === 'phone' ? 'IMEI' : 'Serial'}: {device.imei}
          </p>
          <p className="mt-2 text-sm text-slate-300">
            {device.os} • {device.model}
          </p>
        </div>
      </div>

      <div className="col-span-12 lg:col-span-3">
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

      <div className="hidden h-24 w-px bg-slate-800 lg:block" />

      <div className="col-span-12 flex justify-start gap-8 lg:col-span-3 lg:justify-end">
        <ActionButton
          icon={MapPin}
          label="Locate"
          tone="blue"
          onClick={() => onLocate(device.id)}
        />

        <ActionButton
          icon={Lock}
          label={device.status === 'LOCKED' ? 'Unlock' : 'Lock'}
          tone="emerald"
          onClick={() => onToggleLock(device.id)}
        />

        {thirdAction && (
          <ActionButton
            icon={
              thirdAction === 'Backup'
                ? Cloud
                : thirdAction === 'Play Sound'
                ? Volume2
                : Shield
            }
            label={thirdAction === 'Recovery' ? 'Lost Mode' : thirdAction}
            tone={thirdAction === 'Backup' ? 'purple' : 'orange'}
            onClick={() => onMainAction(device.id, thirdAction)}
          />
        )}

        <ActionButton
          icon={EllipsisVertical}
          label="More"
          tone="slate"
          onClick={() => onMore(device.id)}
        />
      </div>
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
    battery: number | null;
  };
}) {
  const tone =
    device.statusTone === 'green'
      ? 'text-emerald-400'
      : device.statusTone === 'orange'
      ? 'text-orange-400'
      : device.statusTone === 'red'
      ? 'text-red-400'
      : 'text-slate-400';

  return (
    <div className="space-y-2 text-sm">
      <p className={`flex items-center gap-2 font-bold ${tone}`}>
        <span
          className={`h-3 w-3 rounded-full ${tone.replace('text-', 'bg-')}`}
        />
        {device.status === 'ONLINE'
          ? 'Online'
          : device.status === 'LOCKED'
          ? 'Locked'
          : 'Offline'}
      </p>

      <p className="text-slate-300">{device.lastSeen}</p>

      <p className="flex items-center gap-2 text-slate-300">
        <MapPin className="h-4 w-4 text-slate-400" />
        <span className="truncate">{device.location}</span>
      </p>

      <p className="text-slate-300">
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
  onClick: () => void;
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
      className="flex min-w-17.5 flex-col items-center gap-2 text-sm font-medium text-slate-200">
      <span
        className={`flex h-14 w-14 items-center justify-center rounded-xl border ${tones[tone]}`}>
        <Icon className="h-7 w-7" />
      </span>
      {label}
    </button>
  );
}

function DeviceArt({
  type,
}: {
  type:
    | 'laptop-blue'
    | 'watch-black'
    | 'tablet-purple'
    | 'phone-purple'
    | 'airpods'
    | 'phone-default';
}) {
  if (type === 'laptop-blue') {
    return (
      <div className="flex h-20 w-24 shrink-0 items-end justify-center">
        <div className="h-14 w-20 rounded border border-slate-600 bg-linear-to-br from-blue-900 via-fuchsia-600 to-cyan-400 p-1">
          <div className="h-full rounded-sm bg-black/10" />
        </div>
        <div className="absolute mt-16 h-1 w-24 rounded-full bg-slate-500" />
      </div>
    );
  }

  if (type === 'watch-black') {
    return (
      <div className="flex h-24 w-20 shrink-0 items-center justify-center">
        <div className="h-20 w-14 rounded-[1.2rem] border-4 border-slate-500 bg-black p-1">
          <div className="flex h-full items-center justify-center rounded-xl border border-orange-500 bg-black">
            <Watch className="h-8 w-8 text-orange-400" />
          </div>
        </div>
      </div>
    );
  }

  if (type === 'tablet-purple') {
    return (
      <div className="h-20 w-16 shrink-0 rounded-lg border border-slate-500 bg-slate-950 p-1">
        <div className="h-full rounded-md bg-linear-to-br from-purple-950 via-purple-500 to-slate-950" />
      </div>
    );
  }

  if (type === 'phone-purple') {
    return (
      <div className="h-20 w-14 shrink-0 rounded-lg border border-slate-500 bg-slate-950 p-1">
        <div className="h-full rounded-md bg-linear-to-br from-slate-900 via-purple-500 to-black" />
      </div>
    );
  }

  if (type === 'airpods') {
    return (
      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-slate-950/40">
        <div className="relative h-12 w-16 rounded-2xl bg-white shadow-lg">
          <div className="absolute -top-4 left-2 h-8 w-6 rounded-full bg-white" />
          <div className="absolute -top-4 right-2 h-8 w-6 rounded-full bg-white" />
        </div>
      </div>
    );
  }

  return (
    <div className="h-20 w-14 shrink-0 rounded-lg border border-slate-500 bg-slate-950 p-1">
      <div className="h-full rounded-md bg-linear-to-b from-slate-200 via-slate-900 to-orange-500" />
    </div>
  );
}

function MapPanel({
  devices,
  activeId,
  onActiveIdChange,
}: {
  devices: Device[];
  activeId: string;
  onActiveIdChange: (id: string) => void;
}) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const layerRef = useRef<Leaflet.LayerGroup | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const [discoveredDevices, setDiscoveredDevices] = useState<Device[]>([]);
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [statusNow, setStatusNow] = useState(Date.now());
  const [telemetryFilter, setTelemetryFilter] = useState<
    'ALL' | 'LIVE' | 'STALE'
  >('ALL');
  const [positions, setPositions] = useState<
    Record<string, {lat: number; lng: number; updatedAt: string}>
  >(() => {
    return Object.fromEntries(
      devices.map(d => [
        d.id,
        {
          lat: d.lat,
          lng: d.lng,
          updatedAt: new Date().toISOString(),
        },
      ]),
    );
  });

  const normalizeDeviceType = (value?: string): DeviceType => {
    const key = String(value || '').toUpperCase();
    if (key === 'PHONE') {
      return 'phone';
    }
    if (key === 'LAPTOP' || key === 'DESKTOP') {
      return 'laptop';
    }
    if (key === 'TABLET') {
      return 'tablet';
    }
    if (key === 'OTHER') {
      return 'earbuds';
    }
    return 'phone';
  };

  const toUiStatus = (value?: string): DeviceStatus => {
    const key = String(value || '').toUpperCase();
    if (key === 'ONLINE' || key === 'OFFLINE' || key === 'LOCKED') {
      return key;
    }
    return 'OFFLINE';
  };

  const allDevices = useMemo(() => {
    const map = new Map<string, Device>();
    devices.forEach(device => map.set(device.id, device));
    discoveredDevices.forEach(device => {
      if (!map.has(device.id)) {
        map.set(device.id, device);
      }
    });
    return Array.from(map.values());
  }, [devices, discoveredDevices]);
  const [trails, setTrails] = useState<Record<string, [number, number][]>>(
    () => {
      return Object.fromEntries(
        devices.map(d => [d.id, [[d.lat, d.lng]] as [number, number][]]),
      );
    },
  );
  const markerColorById = useMemo(
    () => ({
      '1': '#22c55e',
      '2': '#38bdf8',
      '3': '#f59e0b',
      '4': '#a855f7',
      '5': '#ef4444',
    }),
    [],
  );
  const markerDotClassById = useMemo(
    () => ({
      '1': {dot: 'bg-emerald-400', ping: 'bg-emerald-400/70'},
      '2': {dot: 'bg-sky-400', ping: 'bg-sky-400/70'},
      '3': {dot: 'bg-amber-400', ping: 'bg-amber-400/70'},
      '4': {dot: 'bg-purple-400', ping: 'bg-purple-400/70'},
      '5': {dot: 'bg-red-400', ping: 'bg-red-400/70'},
    }),
    [],
  );

  useEffect(() => {
    let cancelled = false;

    const initializeMap = async () => {
      if (!mapElRef.current || mapRef.current) {
        return;
      }

      const L = await import('leaflet');
      if (cancelled || !mapElRef.current || mapRef.current) {
        return;
      }

      leafletRef.current = L;

      const map = L.map(mapElRef.current, {
        zoomControl: true,
        attributionControl: true,
      }).setView([37.7749, -122.4194], 10);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);

      const layer = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerRef.current = layer;
    };

    void initializeMap();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !mapElRef.current) {
      return;
    }

    const map = mapRef.current;
    const container = mapElRef.current;
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, []);

  // Fetch latest known positions from the API on mount, then keep live via SSE
  useEffect(() => {
    const userId = getCurrentUserId();

    const syncRegisteredDevices = async () => {
      try {
        const payload = await deviceApi.list();
        if (!Array.isArray(payload)) {
          return;
        }

        const mapped = payload.map((item: any) => ({
          id: String(item.id),
          name: String(item.name || `Device ${String(item.id).slice(0, 6)}`),
          type: normalizeDeviceType(item.type),
          model: String(item.model || 'Unknown Model'),
          os: String(item.platform || item.type || 'Unknown OS'),
          imei: String(item.imei || item.serialNumber || 'N/A'),
          status: toUiStatus(item.status),
          lastSeen: item.lastSyncAt ? 'just now' : 'not reported',
          location: String(item.location || 'Awaiting location lock'),
          battery: null,
          action: 'Lost Mode' as const,
          lat: 37.7749,
          lng: -122.4194,
        }));

        setDiscoveredDevices(mapped);
      } catch {
        // Keep existing discovered set when API is temporarily unavailable.
      }
    };

    void syncRegisteredDevices();
    const devicePoll = window.setInterval(() => {
      void syncRegisteredDevices();
    }, 15000);

    // Load initial positions from the latest-heartbeat endpoint
    deviceApi
      .latestLocations(userId)
      .then(
        (
          data: {
            deviceId: string;
            lat: number;
            lng: number;
            updatedAt: string;
          }[],
        ) => {
          if (!Array.isArray(data)) {
            return;
          }
          setPositions(prev => {
            const next = {...prev};
            for (const item of data) {
              next[item.deviceId] = {
                lat: item.lat,
                lng: item.lng,
                updatedAt: item.updatedAt,
              };
            }
            return next;
          });
        },
      )
      .catch(() => {
        // API unavailable — static seed positions already in state
      });

    // Subscribe to real-time GPS updates via Server-Sent Events
    const es = new EventSource(deviceApi.locationStreamUrl(userId));

    es.onmessage = event => {
      try {
        const data = JSON.parse(event.data) as {
          deviceId: string;
          lat: number;
          lng: number;
          updatedAt: string;
        };
        if (typeof data.deviceId !== 'string' || typeof data.lat !== 'number') {
          return;
        }
        setDiscoveredDevices(prev => {
          if (
            devices.some(item => item.id === data.deviceId) ||
            prev.some(item => item.id === data.deviceId)
          ) {
            return prev;
          }
          return [
            {
              id: data.deviceId,
              name: `Device ${data.deviceId.slice(0, 6)}`,
              type: 'phone',
              model: 'Auto-discovered',
              os: 'Unknown OS',
              imei: 'N/A',
              status: 'ONLINE',
              lastSeen: 'just now',
              location: 'Live stream location',
              battery: null,
              action: 'Lost Mode',
              lat: data.lat,
              lng: data.lng,
            },
            ...prev,
          ];
        });
        setPositions(prev => ({
          ...prev,
          [data.deviceId]: {
            lat: data.lat,
            lng: data.lng,
            updatedAt: data.updatedAt,
          },
        }));
      } catch {
        // ignore malformed frames
      }
    };

    es.onerror = () => {
      // EventSource reconnects automatically on transient errors
    };

    return () => {
      clearInterval(devicePoll);
      es.close();
    };
  }, [devices]);

  useEffect(() => {
    const timer = window.setInterval(() => setStatusNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setTrails(prev => {
      const next = {...prev};

      Object.entries(positions).forEach(([id, pos]) => {
        const current = prev[id] ?? [];
        const last = current[current.length - 1];
        if (
          last &&
          Math.abs(last[0] - pos.lat) < 0.00001 &&
          Math.abs(last[1] - pos.lng) < 0.00001
        ) {
          next[id] = current;
          return;
        }

        next[id] = [...current, [pos.lat, pos.lng] as [number, number]].slice(
          -12,
        );
      });

      return next;
    });
  }, [positions]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) {
      return;
    }

    layer.clearLayers();

    allDevices.forEach(device => {
      const pos = positions[device.id];
      if (!pos) {
        return;
      }

      const isActive = activeId === device.id;
      const markerColor =
        markerColorById[device.id as keyof typeof markerColorById] || '#60a5fa';
      const marker = L.circleMarker([pos.lat, pos.lng], {
        radius: isActive ? 9 : 7,
        color: markerColor,
        fillColor: markerColor,
        fillOpacity: 0.9,
        weight: isActive ? 3 : 2,
      }).addTo(layer);

      marker.bindPopup(
        `<div style="font-size:12px;line-height:1.4;min-width:180px;">
          <strong>${device.name}</strong><br/>
          Status: ${device.status}<br/>
          Last Seen: ${device.lastSeen}<br/>
          ${device.location}<br/>
          Lat: ${pos.lat.toFixed(5)}<br/>
          Lng: ${pos.lng.toFixed(5)}
        </div>`,
      );

      marker.on('click', () => onActiveIdChange(device.id));
    });

    const activeTrail = trails[activeId] ?? [];
    if (activeTrail.length > 1) {
      L.polyline(activeTrail, {
        color: '#22d3ee',
        weight: 3,
        opacity: 0.9,
      }).addTo(layer);
    }

    const activePos = positions[activeId];
    if (activePos) {
      map.flyTo([activePos.lat, activePos.lng], Math.max(map.getZoom(), 11), {
        animate: true,
        duration: 0.8,
      });
    }
  }, [
    activeId,
    allDevices,
    onActiveIdChange,
    positions,
    trails,
    markerColorById,
  ]);

  const getLastAgeLabel = (updatedAt?: string) => {
    if (!updatedAt) {
      return 'N/A';
    }
    const ageSeconds = Math.max(
      0,
      Math.floor((statusNow - new Date(updatedAt).getTime()) / 1000),
    );
    if (ageSeconds < 60) {
      return `${ageSeconds}s ago`;
    }
    if (ageSeconds < 3600) {
      return `${Math.floor(ageSeconds / 60)}m ago`;
    }
    return `${Math.floor(ageSeconds / 3600)}h ago`;
  };

  const getHealth = (device: Device) => {
    const pos = positions[device.id];
    if (!pos) {
      return {
        label: 'No Signal',
        className: 'text-slate-300 bg-slate-800/80 border-slate-700',
      };
    }
    const ageSeconds = Math.max(
      0,
      Math.floor((statusNow - new Date(pos.updatedAt).getTime()) / 1000),
    );
    if (ageSeconds <= 120) {
      return {
        label: 'Live',
        className: 'text-emerald-300 bg-emerald-900/40 border-emerald-600/40',
      };
    }
    if (ageSeconds <= 600) {
      return {
        label: 'Delayed',
        className: 'text-amber-300 bg-amber-900/35 border-amber-600/40',
      };
    }
    return {
      label: 'Stale',
      className: 'text-red-300 bg-red-900/35 border-red-600/40',
    };
  };

  const getBatteryClass = (battery: number | null) => {
    if (battery == null) {
      return 'text-slate-300 bg-slate-800/80 border-slate-700';
    }
    if (battery >= 70) {
      return 'text-emerald-300 bg-emerald-900/40 border-emerald-600/40';
    }
    if (battery >= 30) {
      return 'text-amber-300 bg-amber-900/35 border-amber-600/40';
    }
    return 'text-red-300 bg-red-900/35 border-red-600/40';
  };

  const locationPreviewDevices = allDevices.slice(0, 5);

  const filteredTelemetryDevices = allDevices.filter(device => {
    if (telemetryFilter === 'ALL') {
      return true;
    }
    const health = getHealth(device).label;
    if (telemetryFilter === 'LIVE') {
      return health === 'Live';
    }
    return health !== 'Live';
  });

  const telemetryCounts = allDevices.reduce(
    (acc, device) => {
      const health = getHealth(device).label;
      acc.all += 1;
      if (health === 'Live') {
        acc.live += 1;
      } else {
        acc.stale += 1;
      }
      return acc;
    },
    {live: 0, stale: 0, all: 0},
  );

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-800 bg-linear-to-b from-[#0a1730] via-[#071426] to-[#06111d] shadow-[0_24px_80px_rgba(0,0,0,0.35)]">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.22em] text-cyan-300">
            Last Known Locations
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Live tracking from registered devices
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAllLocations(value => !value)}
          className="inline-flex items-center gap-1 text-[13px] font-medium text-cyan-300 hover:text-cyan-200">
          {showAllLocations ? 'Hide All' : 'View All'}
          {showAllLocations ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="p-4">
        <div className="relative h-[clamp(18rem,42vh,30rem)] overflow-hidden rounded-2xl border border-slate-800 bg-[#08172a]">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(34,211,238,0.12),transparent_58%)]" />
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(0deg,transparent_48%,rgba(34,211,238,0.08)_49%,rgba(34,211,238,0.08)_51%,transparent_52%),linear-gradient(90deg,transparent_48%,rgba(34,211,238,0.08)_49%,rgba(34,211,238,0.08)_51%,transparent_52%)] bg-size-[42px_42px] opacity-45" />
          <div className="pointer-events-none absolute inset-0 origin-center animate-[spin_4.2s_linear_infinite] bg-[conic-gradient(from_0deg_at_50%_55%,rgba(34,211,238,0.34)_0deg,rgba(34,211,238,0.1)_24deg,transparent_58deg)]" />
          <div ref={mapElRef} className="h-full w-full opacity-90" />

          <div className="pointer-events-none absolute left-4 top-4 rounded-lg border border-cyan-400/40 bg-slate-950/90 px-2.5 py-1 text-[11px] text-cyan-300">
            Live tracking refresh: 5s
          </div>

          <div className="pointer-events-none absolute bottom-4 left-4 rounded-xl border border-slate-700 bg-slate-950/85 px-4 py-3 shadow-2xl backdrop-blur-sm">
            <p className="text-base font-bold text-white">
              {allDevices.find(device => device.id === activeId)?.name ??
                'San Francisco'}
            </p>
            <p className="mt-1 text-[12px] text-slate-300">
              {positions[activeId]
                ? `${positions[activeId].lat.toFixed(4)}, ${positions[
                    activeId
                  ].lng.toFixed(4)}`
                : 'Tap a device to pin it on the map'}
            </p>
          </div>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/55">
          {locationPreviewDevices.map((device, index) => {
            const position = positions[device.id];
            const health = getHealth(device);
            const isActive = activeId === device.id;
            const locationLabel = position
              ? `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
              : device.location;

            return (
              <button
                key={device.id}
                type="button"
                onClick={() => onActiveIdChange(device.id)}
                className={[
                  'grid w-full grid-cols-[26px_1fr_auto_1.1fr] items-center gap-3 border-b border-slate-800/70 px-4 py-3 text-left transition last:border-b-0',
                  index % 2 === 0 ? 'bg-slate-950/20' : 'bg-slate-900/20',
                  isActive
                    ? 'bg-cyan-500/10 ring-1 ring-cyan-400/35'
                    : 'hover:bg-slate-900/40',
                ].join(' ')}>
                <span className="relative inline-flex h-4 w-4">
                  <span
                    className={`absolute inset-0 animate-ping rounded-full ${
                      markerDotClassById[
                        device.id as keyof typeof markerDotClassById
                      ]?.ping || 'bg-sky-400/70'
                    }`}
                  />
                  <span
                    className={`relative h-4 w-4 rounded-full border border-white/35 ${
                      markerDotClassById[
                        device.id as keyof typeof markerDotClassById
                      ]?.dot || 'bg-sky-400'
                    }`}
                  />
                </span>

                <div className="min-w-0">
                  <p className="truncate text-[15px] font-semibold text-white">
                    {device.name}
                  </p>
                </div>

                <p className="text-[13px] text-slate-300">
                  {getLastAgeLabel(position?.updatedAt)}
                </p>

                <div className="min-w-0 text-right text-[13px] text-slate-300">
                  <span className="truncate">{locationLabel}</span>
                </div>

                <div className="col-span-4 mt-2 flex items-center gap-2 pl-7">
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] ${health.className}`}>
                    {health.label}
                  </span>
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] ${getBatteryClass(
                      device.battery,
                    )}`}>
                    {device.battery == null
                      ? 'Battery N/A'
                      : `Battery ${device.battery}%`}
                  </span>
                  <span className="rounded-md border border-cyan-700/40 bg-cyan-950/30 px-1.5 py-0.5 text-[10px] text-cyan-200">
                    {position ? 'Tracked' : 'Registered'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {showAllLocations && (
          <div className="mt-3 overflow-hidden rounded-2xl border border-slate-700 bg-[#071224]">
            <div className="border-b border-slate-800 px-5 py-3">
              <p className="text-xs font-bold uppercase tracking-wide text-cyan-300">
                Device Location List
              </p>
              <h3 className="mt-0.5 text-lg font-black text-white">
                All Last Known Locations
              </h3>
            </div>
            <div className="overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-900/70 text-xs uppercase tracking-wide text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Device Name</th>
                    <th className="px-4 py-3">Last Seen</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {allDevices.map(device => {
                    const position = positions[device.id];
                    const health = getHealth(device);
                    const locationLabel = position
                      ? `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`
                      : device.location;
                    return (
                      <tr
                        key={device.id}
                        className="cursor-pointer border-t border-slate-800/80 hover:bg-slate-800/30"
                        onClick={() => onActiveIdChange(device.id)}>
                        <td className="px-4 py-3 font-medium text-white">
                          {device.name}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          {getLastAgeLabel(position?.updatedAt)}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <span className="inline-flex items-center gap-2">
                            <MapPin className="h-4 w-4 text-cyan-400" />
                            {locationLabel}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] ${health.className}`}>
                            {health.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ActivityPanel() {
  const [showAllActivity, setShowAllActivity] = useState(false);
  const activity = [
    {
      title: 'Lost Mode enabled on iPhone 14 Pro Max',
      time: '2 min ago',
      icon: Lock,
      iconClassName: 'bg-emerald-500/12 text-emerald-400',
    },
    {
      title: 'Device locked remotely on iPhone 12',
      time: '3 days ago',
      icon: Lock,
      iconClassName: 'bg-red-500/12 text-red-400',
    },
    {
      title: 'Backup completed for MacBook Pro 16"',
      time: 'Yesterday, 11:42 PM',
      icon: Cloud,
      iconClassName: 'bg-emerald-500/12 text-emerald-400',
    },
    {
      title: 'New device registered: iPad Air (5th Gen)',
      time: 'May 19, 2024',
      icon: Smartphone,
      iconClassName: 'bg-sky-500/12 text-sky-400',
    },
    {
      title: 'SIM change detected on iPhone 14 Pro Max',
      time: 'May 18, 2024',
      icon: Bell,
      iconClassName: 'bg-fuchsia-500/12 text-fuchsia-400',
    },
    {
      title: 'Last known location refreshed for Apple Watch Ultra 2',
      time: 'May 17, 2024',
      icon: MapPin,
      iconClassName: 'bg-sky-500/12 text-sky-400',
    },
    {
      title: 'Security alert reviewed for iPhone 14 Pro Max',
      time: 'May 16, 2024',
      icon: ShieldCheck,
      iconClassName: 'bg-amber-500/12 text-amber-400',
    },
  ];
  const visibleActivity = showAllActivity ? activity : activity.slice(0, 5);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 px-5 py-4.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
      <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-4">
        <h2 className="text-[14px] font-bold text-slate-100">
          Recent Activity
        </h2>
        <button
          type="button"
          onClick={() => setShowAllActivity(value => !value)}
          className="text-[12.5px] font-medium text-cyan-300 transition hover:text-cyan-200">
          {showAllActivity ? 'Show Less' : 'View All'}
        </button>
      </div>

      <div className="space-y-5">
        {visibleActivity.map(item => {
          const Icon = item.icon;

          return (
            <div key={item.title} className="flex items-start gap-4">
              <div
                className={[
                  'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]',
                  item.iconClassName,
                ].join(' ')}>
                <Icon className="h-5.5 w-5.5" />
              </div>
              <div className="space-y-1 pt-0.5">
                <p className="text-[12.5px] font-medium leading-snug text-slate-100">
                  {item.title}
                </p>
                <p className="text-[11.5px] leading-none text-slate-400">
                  {item.time}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

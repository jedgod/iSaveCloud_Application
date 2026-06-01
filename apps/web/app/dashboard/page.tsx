'use client';

import React, {useEffect, useMemo, useState} from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  Activity,
  CheckCircle,
  Lock,
  MapPin,
  Power,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import {AppShell} from '../../components/app-shell';
import { DashboardPlanBanner } from '@/components/auth/subscription-route-gate';

type Device = {
  id: string;
  name: string;
  status: 'Healthy' | 'Warning';
  health: number;
  storage: string;
  os: string;
  lastSeen: string;
  location: string;
  lat: number;
  lng: number;
  locked: boolean;
};

const initialDevices: Device[] = [
  {
    id: 'ISC-D-5F3A7C-24',
    name: "Mom's iPhone 14",
    status: 'Healthy',
    health: 98,
    storage: '45/128 GB',
    os: 'iOS 17.5.1',
    lastSeen: '2 min ago',
    location: 'Cebu City',
    lat: 10.3157,
    lng: 123.8854,
    locked: false,
  },
  {
    id: 'ISC-D-847291-26',
    name: "John's Samsung S23",
    status: 'Warning',
    health: 76,
    storage: '89/256 GB',
    os: 'Android 14',
    lastSeen: '1 hour ago',
    location: 'Manila',
    lat: 14.5995,
    lng: 120.9842,
    locked: false,
  },
  {
    id: 'ISC-D-192837-26',
    name: 'Work Laptop',
    status: 'Healthy',
    health: 95,
    storage: '234/512 GB',
    os: 'Windows 11',
    lastSeen: 'Yesterday',
    location: 'Home',
    lat: 10.2941,
    lng: 123.8724,
    locked: true,
  },
];

const DeviceMap = dynamic(() => import('./device-map').then(mod => mod.DeviceMap), {
  ssr: false,
  loading: () => (
    <div className="grid h-105 place-items-center rounded-b-2xl bg-slate-900 text-sm text-slate-300">Loading map...</div>
  ),
});

function ProgressBar({value}: {value: number}): React.JSX.Element {
  const widthClass =
    value >= 95 ? 'w-[95%]' : value >= 90 ? 'w-[90%]' : value >= 80 ? 'w-[80%]' : value >= 70 ? 'w-[70%]' : 'w-[60%]';

  return (
    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-700">
      <div className={`h-full rounded-full ${widthClass} ${value > 90 ? 'bg-emerald-400' : 'bg-amber-400'}`} />
    </div>
  );
}

export default function DashboardPage(): React.JSX.Element {
  const [devices, setDevices] = useState<Device[]>(initialDevices);
  const [monitoringActive, setMonitoringActive] = useState(true);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [showAllLocations, setShowAllLocations] = useState(false);

  const markerPalette = useMemo(
    () => [
      {hex: '#22c55e', dotClass: 'bg-emerald-400', pingClass: 'bg-emerald-400/70'},
      {hex: '#38bdf8', dotClass: 'bg-sky-400', pingClass: 'bg-sky-400/70'},
      {hex: '#f59e0b', dotClass: 'bg-amber-400', pingClass: 'bg-amber-400/70'},
      {hex: '#a855f7', dotClass: 'bg-purple-400', pingClass: 'bg-purple-400/70'},
      {hex: '#ef4444', dotClass: 'bg-red-400', pingClass: 'bg-red-400/70'},
      {hex: '#14b8a6', dotClass: 'bg-teal-400', pingClass: 'bg-teal-400/70'},
      {hex: '#f97316', dotClass: 'bg-orange-400', pingClass: 'bg-orange-400/70'},
    ],
    [],
  );

  const markerColorByDevice = useMemo(() => {
    return devices.reduce<Record<string, (typeof markerPalette)[number]>>((accumulator, device, index) => {
      accumulator[device.id] = markerPalette[index % markerPalette.length];
      return accumulator;
    }, {});
  }, [devices, markerPalette]);

  useEffect(() => {
    if (!monitoringActive) return undefined;

    const interval = setInterval(() => {
      setDevices(previous =>
        previous.map(device => {
          const health = Math.round(Math.max(65, Math.min(100, device.health + (Math.random() * 8 - 4))));
          return {
            ...device,
            health,
            status: health > 84 ? 'Healthy' : 'Warning',
            lastSeen: Math.random() > 0.6 ? 'Just now' : device.lastSeen,
          };
        }),
      );
    }, 3500);

    return () => clearInterval(interval);
  }, [monitoringActive]);

  const handleLock = (id: string): void => {
    const target = devices.find(device => device.id === id);
    if (!target) return;

    const willLock = !target.locked;
    setDevices(previous => previous.map(device => (device.id === id ? {...device, locked: willLock} : device)));
    window.alert(`Device ${id} ${willLock ? 'Locked' : 'Unlocked'}`);
  };

  const handleWipe = (id: string): void => {
    if (window.confirm('This will perform a selective wipe. Continue?')) {
      window.alert(`Selective wipe initiated for device ${id}`);
    }
  };

  const overallProtection = useMemo(() => {
    const avg = devices.reduce((sum, device) => sum + device.health, 0) / devices.length;
    return Math.round(avg);
  }, [devices]);

  const totalStorageUsed = useMemo(() => {
    const parsed = devices.map(device => {
      const [used] = device.storage.split('/');
      return Number(used.trim()) || 0;
    });
    return parsed.reduce((sum, value) => sum + value, 0);
  }, [devices]);

  return (
    <AppShell
      backgroundClassName="bg-linear-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100"
      contentClassName="mx-auto max-w-7xl p-5 md:p-8"
    >
        <main>
          <DashboardPlanBanner />
          <section className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h1 className="bg-linear-to-r from-cyan-300 to-blue-400 bg-clip-text text-3xl font-black text-transparent md:text-4xl">
                iSaveCloud Dashboard
              </h1>
              <p className="mt-2 text-sm text-slate-400">Real-time protection • 6 devices • Family Secure</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setMonitoringActive(value => !value)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-100"
              >
                <Power className="h-4 w-4" />
                {monitoringActive ? 'Pause Monitoring' : 'Start Monitoring'}
              </button>
              <Link
                href="/register-device"
                className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-black text-slate-900"
              >
                <ShieldCheck className="h-4 w-4" /> Add New Device
              </Link>
            </div>
          </section>

          <section className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <p className="text-sm text-slate-300">Devices Registered</p>
              <p className="mt-2 text-4xl font-black text-white">{devices.length}</p>
            </article>
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <p className="text-sm text-slate-300">Overall Protection</p>
              <p className="mt-2 text-4xl font-black text-emerald-300">{overallProtection}%</p>
              <ProgressBar value={overallProtection} />
            </article>
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <p className="text-sm text-slate-300">Storage Used</p>
              <p className="mt-2 text-4xl font-black text-white">{totalStorageUsed} GB</p>
              <ProgressBar value={72} />
            </article>
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <p className="text-sm text-slate-300">Live Monitoring</p>
              <p className="mt-2 text-4xl font-black text-emerald-300">{monitoringActive ? 'ACTIVE' : 'PAUSED'}</p>
              <p className="mt-1 text-xs text-slate-400">Auto update every 3.5s</p>
            </article>
          </section>

          <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5 lg:col-span-6">
              <h2 className="text-xl font-black">Your Devices</h2>
              <div className="mt-4 space-y-3">
                {devices.map(device => (
                  <div
                    key={device.id}
                    className="group flex w-full items-center justify-between rounded-2xl border border-slate-700 bg-slate-950 p-4 text-left transition hover:border-cyan-400/40"
                  >
                    <div className="flex items-center gap-4">
                      <Smartphone className="h-9 w-9 text-slate-400 transition group-hover:text-cyan-300" />
                      <div>
                        <p className="font-semibold text-white">{device.name}</p>
                        <p className="text-xs text-slate-400">{device.id} • {device.os}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 md:gap-5">
                      <div className="text-right">
                        <p className="text-xs text-slate-400">Health</p>
                        <p className={`font-black ${device.health > 90 ? 'text-emerald-300' : 'text-amber-300'}`}>{device.health}%</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedDevice(device)}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-200"
                        aria-label="View device details"
                        title="View device details"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLock(device.id)}
                        className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold"
                        aria-label={device.locked ? 'Unlock device' : 'Lock device'}
                        title={device.locked ? 'Unlock device' : 'Lock device'}
                      >
                        <Lock className="mr-1 inline h-3.5 w-3.5" /> {device.locked ? 'Unlock' : 'Lock'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleWipe(device.id)}
                        className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-200"
                        aria-label="Selective wipe"
                        title="Selective wipe"
                      >
                        <Trash2 className="mr-1 inline h-3.5 w-3.5" /> Wipe
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </article>

            <article className="overflow-hidden rounded-2xl border border-white/10 bg-white/5 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-white/10 p-5">
                <h2 className="inline-flex items-center gap-2 text-xl font-black">
                  <MapPin className="h-5 w-5 text-red-300" /> Last Known Locations
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAllLocations(value => !value)}
                  className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
                  aria-controls="location-list"
                >
                  {showAllLocations ? 'Hide All' : 'View All'}
                </button>
              </div>
              <DeviceMap
                devices={devices.map(device => ({
                  ...device,
                  markerColor: markerColorByDevice[device.id].hex,
                }))}
              />

              <div
                id="location-list"
                className={`border-t border-white/10 transition-all duration-300 ${showAllLocations ? 'max-h-105 opacity-100' : 'max-h-0 opacity-0'}`}
              >
                <div className="max-h-105 overflow-y-auto">
                  {devices.map((device, index) => (
                    <div
                      key={device.id}
                      className={`grid grid-cols-[1.4fr_1fr_2fr] items-center gap-3 border-b border-slate-800 px-5 py-3 text-sm ${index % 2 === 0 ? 'bg-slate-950/45' : 'bg-slate-900/35'}`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="relative inline-flex h-3 w-3">
                          <span className={`absolute inset-0 animate-ping rounded-full ${markerColorByDevice[device.id].pingClass}`} />
                          <span className={`relative h-3 w-3 rounded-full border border-white/40 ${markerColorByDevice[device.id].dotClass}`} />
                        </span>
                        <span className="font-semibold text-slate-100">{device.name}</span>
                      </div>
                      <span className="text-slate-300">{device.lastSeen}</span>
                      <span className="text-slate-300">{device.location}</span>
                    </div>
                  ))}
                </div>
              </div>
            </article>
          </section>

          <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="inline-flex items-center gap-2 text-xl font-black">
                <Users className="h-5 w-5 text-cyan-300" /> Family Group Overview
              </h2>
              <div className="mt-5 flex flex-wrap gap-4">
                {['Mom', 'Dad', 'Jane', 'John', 'Grandma'].map(name => (
                  <div key={name} className="text-center">
                    <div className="mx-auto mb-2 grid h-14 w-14 place-items-center rounded-2xl bg-linear-to-br from-cyan-400 to-blue-500 text-lg font-black text-slate-900">
                      {name[0]}
                    </div>
                    <p className="text-sm font-semibold">{name}</p>
                    <p className="text-xs text-emerald-300">Protected</p>
                  </div>
                ))}
              </div>
            </article>

            <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="inline-flex items-center gap-2 text-xl font-black">
                <Activity className="h-5 w-5 text-cyan-300" /> Recent System Activity
              </h2>
              <div className="mt-4 space-y-3 text-sm text-slate-200">
                {[
                  "Remote lock executed on Mom's iPhone",
                  'Data sync completed across all devices',
                  "John's Samsung detected new location",
                  'Security patch applied successfully',
                ].map(item => (
                  <div key={item} className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-950/80 p-3">
                    <CheckCircle className="mt-0.5 h-4 w-4 text-emerald-300" />
                    <p>{item}</p>
                  </div>
                ))}
              </div>
            </article>
          </section>
      </main>

        {selectedDevice ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-2xl rounded-2xl border border-white/10 bg-slate-900 p-6 text-slate-100 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-xl font-black">Device Report — {selectedDevice.name}</h3>
                <button
                  type="button"
                  onClick={() => setSelectedDevice(null)}
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm"
                  aria-label="Close device report"
                  title="Close device report"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-700 bg-slate-950 p-4">
                  <p className="text-sm text-slate-400">Health</p>
                  <p className="mt-1 text-4xl font-black text-emerald-300">{selectedDevice.health}%</p>
                </div>
                <div className="rounded-xl border border-slate-700 bg-slate-950 p-4">
                  <p className="text-sm text-slate-400">Last Seen</p>
                  <p className="mt-2 text-lg">{selectedDevice.lastSeen}</p>
                </div>
              </div>

              <div className="mt-6 flex gap-3">
                <button
                  type="button"
                  onClick={() => handleLock(selectedDevice.id)}
                  className="flex-1 rounded-xl border border-slate-600 bg-slate-800 px-4 py-3 text-sm font-semibold"
                >
                  <Lock className="mr-2 inline h-4 w-4" /> {selectedDevice.locked ? 'Unlock Device' : 'Lock Device'}
                </button>
                <button
                  type="button"
                  onClick={() => handleWipe(selectedDevice.id)}
                  className="flex-1 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-200"
                >
                  <Trash2 className="mr-2 inline h-4 w-4" /> Selective Wipe
                </button>
              </div>
            </div>
          </div>
        ) : null}
    </AppShell>
  );
}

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
import {AppShell} from '@/components/app-shell';
import {describeCommandError, sendDeviceCommand} from '@/features/protection/device-command';
import {DashboardPlanBanner} from '@/components/auth/subscription-route-gate';
import {
  getEntitlements,
  normalizePlanId,
  type EntitlementsResponse,
} from '@/lib/entitlements';
import {type SubscriptionPlanLevel} from '@/lib/plan-catalog';
import {getCurrentUserId, liveRequest} from '@/lib/live-api-client';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {useI18n} from '@/components/i18n-provider';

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

type ApiDevice = {
  id: string;
  name: string;
  type?: string;
  model?: string;
  status?: string;
  storageUsedGb?: number;
  storageTotalGb?: number;
  lastSyncAt?: string;
  location?: string;
  remoteLockEnabled?: boolean;
};

type DeviceLocation = {
  deviceId: string;
  lat: number;
  lng: number;
  address?: string;
  city?: string;
};

function formatRelativeTime(value?: string): string {
  if (!value) {
    return 'No report';
  }

  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) {
    return 'Just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  if (hours < 24) {
    return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  }
  return `${days} day${days > 1 ? 's' : ''} ago`;
}

function mapApiDevice(
  device: ApiDevice,
  index: number,
  location?: DeviceLocation,
): Device {
  const healthyStatus =
    device.status === 'ONLINE' ||
    device.status === 'SYNCING' ||
    device.status === 'LOCKED';
  const locationLabel =
    location?.address ||
    location?.city ||
    device.location ||
    'Location pending';
  const baseLat = 10.3157 + index * 0.008;
  const baseLng = 123.8854 + index * 0.008;

  return {
    id: device.id,
    name: device.name || `Device ${index + 1}`,
    status: healthyStatus ? 'Healthy' : 'Warning',
    health: healthyStatus ? 95 : 78,
    storage: `${Math.round(Number(device.storageUsedGb || 0))}/${Math.round(
      Number(device.storageTotalGb || 0),
    )} GB`,
    os: device.model || device.type || 'Unknown',
    lastSeen: formatRelativeTime(device.lastSyncAt),
    location: locationLabel,
    lat: location?.lat ?? baseLat,
    lng: location?.lng ?? baseLng,
    locked: device.status === 'LOCKED' || Boolean(device.remoteLockEnabled),
  };
}

const DeviceMap = dynamic(
  () => import('../device-map').then(mod => mod.DeviceMap),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-[420px] place-items-center rounded-b-2xl bg-slate-900 text-sm text-slate-300">
        Loading map...
      </div>
    ),
  },
);

function ProgressBar({value}: {value: number}): React.JSX.Element {
  const widthClass =
    value >= 95
      ? 'w-[95%]'
      : value >= 90
      ? 'w-[90%]'
      : value >= 80
      ? 'w-[80%]'
      : value >= 70
      ? 'w-[70%]'
      : 'w-[60%]';

  return (
    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-700">
      <div
        className={`h-full rounded-full ${widthClass} ${
          value > 90 ? 'bg-emerald-400' : 'bg-amber-400'
        }`}
      />
    </div>
  );
}

function formatLimit(value: number | null | undefined): string {
  return value == null ? 'Unlimited' : String(value);
}

function getPlanLabel(plan: SubscriptionPlanLevel): string {
  if (plan === 'enterprise') {
    return 'Enterprise';
  }
  if (plan === 'pro') {
    return 'Pro';
  }
  if (plan === 'basic') {
    return 'Basic';
  }
  return 'Free';
}

export default function DashboardPage(): React.JSX.Element {
  const {t} = useI18n();
  const [devices, setDevices] = useState<Device[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementsResponse | null>(
    null,
  );
  const [monitoringActive, setMonitoringActive] = useState(true);
  const [lockingId, setLockingId] = useState('');
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [showAllLocations, setShowAllLocations] = useState(false);
  const [wipeTarget, setWipeTarget] = useState<Device | null>(null);
  const [statusDialogMessage, setStatusDialogMessage] = useState<string | null>(
    null,
  );

  const planId = normalizePlanId(entitlements?.plan.id);
  const planLabel = getPlanLabel(planId);
  const deviceLimit =
    entitlements?.limits?.devices ??
    (planId === 'enterprise'
      ? null
      : planId === 'pro'
      ? 25
      : planId === 'basic'
      ? 5
      : 1);
  const storageLimitGb =
    entitlements?.limits?.storageGb ??
    (planId === 'enterprise'
      ? 110
      : planId === 'pro'
      ? 20
      : planId === 'basic'
      ? 10
      : 3);
  const recoveryCaseLimit =
    entitlements?.limits?.recoveryCases ??
    (planId === 'enterprise'
      ? null
      : planId === 'pro'
      ? 25
      : planId === 'basic'
      ? 5
      : 1);
  const visibleDevices =
    deviceLimit == null ? devices : devices.slice(0, Math.max(0, deviceLimit));
  const planDeviceLimitLabel = formatLimit(deviceLimit);
  const planRecoveryLimitLabel = formatLimit(recoveryCaseLimit);
  const hasReachedDeviceLimit =
    deviceLimit != null && visibleDevices.length >= deviceLimit;
  const isFreePlan = planId === 'free';

  const markerPalette = useMemo(
    () => [
      {
        hex: '#22c55e',
        dotClass: 'bg-emerald-400',
        pingClass: 'bg-emerald-400/70',
      },
      {hex: '#38bdf8', dotClass: 'bg-sky-400', pingClass: 'bg-sky-400/70'},
      {hex: '#f59e0b', dotClass: 'bg-amber-400', pingClass: 'bg-amber-400/70'},
      {
        hex: '#a855f7',
        dotClass: 'bg-purple-400',
        pingClass: 'bg-purple-400/70',
      },
      {hex: '#ef4444', dotClass: 'bg-red-400', pingClass: 'bg-red-400/70'},
      {hex: '#14b8a6', dotClass: 'bg-teal-400', pingClass: 'bg-teal-400/70'},
      {
        hex: '#f97316',
        dotClass: 'bg-orange-400',
        pingClass: 'bg-orange-400/70',
      },
    ],
    [],
  );

  const markerColorByDevice = useMemo(() => {
    return visibleDevices.reduce<
      Record<string, (typeof markerPalette)[number]>
    >((accumulator, device, index) => {
      accumulator[device.id] = markerPalette[index % markerPalette.length];
      return accumulator;
    }, {});
  }, [visibleDevices, markerPalette]);

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (!cancelled) {
          setEntitlements(data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEntitlements(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadDevices() {
      try {
        setDevicesLoading(true);
        setDevicesError(null);

        const [apiDevices, latestLocations] = await Promise.all([
          liveRequest<ApiDevice[]>('/devices'),
          liveRequest<DeviceLocation[]>(
            `/devices/location/latest?userId=${encodeURIComponent(
              getCurrentUserId(),
            )}`,
          ).catch(() => []),
        ]);

        if (cancelled) {
          return;
        }

        const locationByDevice: Record<string, DeviceLocation> = {};
        for (const item of latestLocations) {
          locationByDevice[item.deviceId] = item;
        }

        setDevices(
          apiDevices.map((device, index) =>
            mapApiDevice(device, index, locationByDevice[device.id]),
          ),
        );
      } catch (error) {
        if (!cancelled) {
          setDevices([]);
          setDevicesError(
            error instanceof Error ? error.message : t('m.myDevicesScreen.unableToLoadDevices'),
          );
        }
      } finally {
        if (!cancelled) {
          setDevicesLoading(false);
        }
      }
    }

    void loadDevices();
    const timer = window.setInterval(() => {
      void loadDevices();
    }, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!monitoringActive) {
      return undefined;
    }

    const interval = setInterval(() => {
      setDevices(previous =>
        previous.map(device => {
          const health = Math.round(
            Math.max(
              65,
              Math.min(100, device.health + (Math.random() * 8 - 4)),
            ),
          );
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

  const handleLock = async (id: string): Promise<void> => {
    const target = devices.find(device => device.id === id);
    if (!target) {
      return;
    }
    if (lockingId) return;
    setLockingId(id);
    try {
      await sendDeviceCommand(id, 'REMOTE_LOCK', 'Lock requested from Advanced Device Management');
      setStatusDialogMessage(`Lock requested for ${target.name}. The device will report back when it has acted.`);
    } catch (error) {
      setStatusDialogMessage(describeCommandError(error));
    } finally {
      setLockingId('');
    }
  };

  const handleWipe = (id: string): void => {
    const target = devices.find(device => device.id === id);
    if (!target) {
      return;
    }
    setWipeTarget(target);
  };

  const confirmWipe = (): void => {
    if (!wipeTarget) {
      return;
    }
    setStatusDialogMessage(
      `Selective wipe initiated for device ${wipeTarget.id}.`,
    );
    setWipeTarget(null);
  };

  const overallProtection = useMemo(() => {
    if (!visibleDevices.length) {
      return 0;
    }
    const avg =
      visibleDevices.reduce((sum, device) => sum + device.health, 0) /
      visibleDevices.length;
    return Math.round(avg);
  }, [visibleDevices]);

  const totalStorageUsed = useMemo(() => {
    const parsed = visibleDevices.map(device => {
      const [used] = device.storage.split('/');
      return Number(used.trim()) || 0;
    });
    return parsed.reduce((sum, value) => sum + value, 0);
  }, [visibleDevices]);

  const storagePercent =
    storageLimitGb > 0
      ? Math.min(100, Math.round((totalStorageUsed / storageLimitGb) * 100))
      : 0;

  return (
    <AppShell
      backgroundClassName="bg-linear-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100"
      contentClassName="mx-auto max-w-7xl p-5 md:p-8">
      <main>
        <DashboardPlanBanner />
        <section className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h1 className="bg-linear-to-r from-cyan-300 to-blue-400 bg-clip-text text-3xl font-black text-transparent md:text-4xl">
              {t('web.advanced.isavecloudDashboard')}
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              {planLabel} {t('web.advanced.plan2')} {visibleDevices.length} of{' '}
              {planDeviceLimitLabel} {t('web.advanced.devices')} {storageLimitGb} {t('web.advanced.gbSecureStorage')}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setMonitoringActive(value => !value)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-100">
              <Power className="h-4 w-4" />
              {monitoringActive ? t('web.advanced.pauseMonitoring') : t('web.advanced.startMonitoring')}
            </button>
            <Link
              href={hasReachedDeviceLimit ? '/billing' : '/register-device'}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-black text-slate-900">
              <ShieldCheck className="h-4 w-4" />{' '}
              {hasReachedDeviceLimit
                ? t('web.advanced.upgradeToAddDevices')
                : t('web.advanced.addNewDevice')}
            </Link>
          </div>
        </section>

        <section className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-sm text-slate-300">{t('web.advanced.devicesRegistered')}</p>
            <p className="mt-2 text-4xl font-black text-white">
              {visibleDevices.length}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('web.advanced.limit')} {planDeviceLimitLabel}
            </p>
          </article>
          <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-sm text-slate-300">{t('web.advanced.overallProtection')}</p>
            <p className="mt-2 text-4xl font-black text-emerald-300">
              {overallProtection}%
            </p>
            <ProgressBar value={overallProtection} />
          </article>
          <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-sm text-slate-300">{t('web.backup.storageUsed')}</p>
            <p className="mt-2 text-4xl font-black text-white">
              {totalStorageUsed} {t('web.advanced.gb')}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {t('web.advanced.limit')} {storageLimitGb} {t('web.advanced.gb')}
            </p>
            <ProgressBar value={storagePercent} />
          </article>
          <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <p className="text-sm text-slate-300">{t('web.advanced.recoveryCases')}</p>
            <p className="mt-2 text-4xl font-black text-white">0</p>
            <p className="mt-1 text-xs text-slate-400">
              {t('web.advanced.limit')} {planRecoveryLimitLabel}
            </p>
          </article>
        </section>

        {isFreePlan ? (
          <section className="mb-8 rounded-2xl border border-cyan-400/20 bg-slate-950/70 p-5">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <h2 className="text-xl font-black text-white">
                  {t('web.advanced.freePlanLimitsAreActive')}
                </h2>
                <p className="mt-2 max-w-3xl text-sm text-slate-300">
                  {t('web.advanced.youCanProtect1Device')}
                </p>
              </div>
              <Link
                href="/billing"
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-black text-slate-950">
                {t('web.advanced.viewUpgradeOptions')}
              </Link>
            </div>
          </section>
        ) : null}

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <article className="rounded-2xl border border-white/10 bg-white/5 p-5 lg:col-span-6">
            <h2 className="text-xl font-black">{t('web.advanced.yourDevices')}</h2>
            {devicesLoading ? (
              <p className="mt-4 text-sm text-slate-400">{t('web.advanced.loadingDevices')}</p>
            ) : null}
            {devicesError ? (
              <p className="mt-4 text-sm text-rose-300">{devicesError}</p>
            ) : null}
            <div className="mt-4 space-y-3">
              {visibleDevices.map(device => (
                <div
                  key={device.id}
                  className="group flex w-full items-center justify-between rounded-2xl border border-slate-700 bg-slate-950 p-4 text-left transition hover:border-cyan-400/40">
                  <div className="flex items-center gap-4">
                    <Smartphone className="h-9 w-9 text-slate-400 transition group-hover:text-cyan-300" />
                    <div>
                      <p className="font-semibold text-white">{device.name}</p>
                      <p className="text-xs text-slate-400">
                        {device.id} • {device.os}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 md:gap-5">
                    <div className="text-right">
                      <p className="text-xs text-slate-400">{t('web.advanced.health')}</p>
                      <p
                        className={`font-black ${
                          device.health > 90
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }`}>
                        {device.health}%
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedDevice(device)}
                      className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-200"
                      aria-label={t('web.advanced.viewDeviceDetails')}
                      title={t('web.advanced.viewDeviceDetails')}>
                      {t('web.advanced.view')}
                    </button>
                    <button
                      type="button"
                      disabled={device.locked || Boolean(lockingId)}
                      onClick={() => void handleLock(device.id)}
                      className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold"
                      aria-label={t('web.advanced.lockDevice')}
                      title={t('web.advanced.lockDevice')}>
                      <Lock className="mr-1 inline h-3.5 w-3.5" /> {t('web.advanced.lock')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWipe(device.id)}
                      className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-200"
                      aria-label={t('web.advanced.selectiveWipe')}
                      title={t('web.advanced.selectiveWipe')}>
                      <Trash2 className="mr-1 inline h-3.5 w-3.5" /> {t('web.advanced.wipe')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </article>

          <article className="overflow-hidden rounded-2xl border border-white/10 bg-white/5 lg:col-span-6">
            <div className="flex items-center justify-between border-b border-white/10 p-5">
              <h2 className="inline-flex items-center gap-2 text-xl font-black">
                <MapPin className="h-5 w-5 text-red-300" /> {t('web.advanced.lastKnownLocations')}
              </h2>
              <button
                type="button"
                onClick={() => setShowAllLocations(value => !value)}
                className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
                aria-controls="location-list">
                {showAllLocations ? t('web.advanced.hideAll') : t('web.activity.viewAll')}
              </button>
            </div>
            <DeviceMap
              devices={visibleDevices.map(device => ({
                ...device,
                markerColor: markerColorByDevice[device.id].hex,
              }))}
            />

            <div
              id="location-list"
              className={`border-t border-white/10 transition-all duration-300 ${
                showAllLocations
                  ? 'max-h-[420px] opacity-100'
                  : 'max-h-0 opacity-0'
              }`}>
              <div className="max-h-[420px] overflow-y-auto">
                {visibleDevices.map((device, index) => (
                  <div
                    key={device.id}
                    className={`grid grid-cols-[1.4fr_1fr_2fr] items-center gap-3 border-b border-slate-800 px-5 py-3 text-sm ${
                      index % 2 === 0 ? 'bg-slate-950/45' : 'bg-slate-900/35'
                    }`}>
                    <div className="flex items-center gap-3">
                      <span className="relative inline-flex h-3 w-3">
                        <span
                          className={`absolute inset-0 animate-ping rounded-full ${
                            markerColorByDevice[device.id].pingClass
                          }`}
                        />
                        <span
                          className={`relative h-3 w-3 rounded-full border border-white/40 ${
                            markerColorByDevice[device.id].dotClass
                          }`}
                        />
                      </span>
                      <span className="font-semibold text-slate-100">
                        {device.name}
                      </span>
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
              <Users className="h-5 w-5 text-cyan-300" />{' '}
              {isFreePlan ? t('web.advanced.upgradeUnlocks') : t('web.advanced.familyGroupOverview')}
            </h2>
            {isFreePlan ? (
              <div className="mt-5 grid gap-3 text-sm text-slate-200">
                {[
                  t('web.advanced.basicProtectUpTo5'),
                  t('web.advanced.proSecureSharingBackupControls'),
                  t('web.advanced.enterpriseAgencyControlsAndUnlimited'),
                ].map(item => (
                  <div
                    key={item}
                    className="rounded-xl border border-slate-700 bg-slate-950/80 p-3">
                    {item}
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap gap-4">
                {['Mom', 'Dad', 'Jane', 'John', 'Grandma'].map(name => (
                  <div key={name} className="text-center">
                    <div className="mx-auto mb-2 grid h-14 w-14 place-items-center rounded-2xl bg-linear-to-br from-cyan-400 to-blue-500 text-lg font-black text-slate-900">
                      {name[0]}
                    </div>
                    <p className="text-sm font-semibold">{name}</p>
                    <p className="text-xs text-emerald-300">{t('web.advanced.protected')}</p>
                  </div>
                ))}
              </div>
            )}
          </article>

          <article className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <h2 className="inline-flex items-center gap-2 text-xl font-black">
              <Activity className="h-5 w-5 text-cyan-300" /> {t('web.advanced.recentSystemActivity')}
            </h2>
            <div className="mt-4 space-y-3 text-sm text-slate-200">
              {[
                t('web.advanced.remoteLockExecutedOnMom'),
                t('web.advanced.dataSyncCompletedAcrossAll'),
                t('web.advanced.johnSSamsungDetectedNew'),
                t('web.advanced.securityPatchAppliedSuccessfully'),
              ].map(item => (
                <div
                  key={item}
                  className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-950/80 p-3">
                  <CheckCircle className="mt-0.5 h-4 w-4 text-emerald-300" />
                  <p>{item}</p>
                </div>
              ))}
            </div>
          </article>
        </section>
      </main>

      {selectedDevice ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true">
          <div className="w-full max-w-2xl rounded-2xl border border-white/10 bg-slate-900 p-6 text-slate-100 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-black">
                {t('web.advanced.deviceReport')} {selectedDevice.name}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedDevice(null)}
                className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm"
                aria-label={t('web.advanced.closeDeviceReport')}
                title={t('web.advanced.closeDeviceReport')}>
                {t('web.advanced.close')}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-700 bg-slate-950 p-4">
                <p className="text-sm text-slate-400">{t('web.advanced.health')}</p>
                <p className="mt-1 text-4xl font-black text-emerald-300">
                  {selectedDevice.health}%
                </p>
              </div>
              <div className="rounded-xl border border-slate-700 bg-slate-950 p-4">
                <p className="text-sm text-slate-400">{t('web.advanced.lastSeen')}</p>
                <p className="mt-2 text-lg">{selectedDevice.lastSeen}</p>
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                disabled={selectedDevice.locked || Boolean(lockingId)}
                onClick={() => void handleLock(selectedDevice.id)}
                className="flex-1 rounded-xl border border-slate-600 bg-slate-800 px-4 py-3 text-sm font-semibold">
                <Lock className="mr-2 inline h-4 w-4" />{' '}
                {lockingId === selectedDevice.id ? t('m.deviceListScreen.working') : t('web.advanced.lockDevice2')}
              </button>
              <button
                type="button"
                onClick={() => handleWipe(selectedDevice.id)}
                className="flex-1 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-200">
                <Trash2 className="mr-2 inline h-4 w-4" /> {t('web.advanced.selectiveWipe2')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Dialog
        open={Boolean(wipeTarget)}
        onOpenChange={open => (open ? null : setWipeTarget(null))}>
        <DialogContent className="max-w-md rounded-2xl border border-slate-700 bg-slate-950 text-white">
          <DialogHeader>
            <DialogTitle>{t('web.advanced.confirmSelectiveWipe')}</DialogTitle>
          </DialogHeader>
          <p className="mt-2 text-sm text-slate-300">
            {t('web.advanced.thisWillQueueASelective')}{' '}
            {wipeTarget?.name || t('web.advanced.theSelectedDevice')}.
          </p>
          <div className="mt-5 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setWipeTarget(null)}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm">
              {t('web.advanced.cancel')}
            </button>
            <button
              type="button"
              onClick={confirmWipe}
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
              {t('web.advanced.continue')}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(statusDialogMessage)}
        onOpenChange={open => (open ? null : setStatusDialogMessage(null))}>
        <DialogContent className="max-w-md rounded-2xl border border-slate-700 bg-slate-950 text-white">
          <DialogHeader>
            <DialogTitle>{t('web.advanced.deviceAction')}</DialogTitle>
          </DialogHeader>
          <p className="mt-2 text-sm text-slate-300">{statusDialogMessage}</p>
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={() => setStatusDialogMessage(null)}
              className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 text-sm text-cyan-200">
              {t('web.advanced.close')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

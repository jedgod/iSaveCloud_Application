'use client';

import {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import Link from 'next/link';
import {
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Cloud,
  Filter,
  HardDrive,
  Laptop,
  Loader2,
  Lock,
  MapPin,
  Monitor,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {RegisterDeviceModal} from '@/features/devices/components/RegisterDeviceModal';
import {OwnershipParityPanel} from '@/features/devices/components/OwnershipParityPanel';
import {RegistrationMetadataPanel} from '@/features/devices/components/RegistrationMetadataPanel';
import {LastKnownLocationsPanel} from '@/features/devices/components/LastKnownLocationsPanel';
import {deviceApi} from '@/features/devices/services/device.api';
import {deviceMoreApi} from '@/features/devices/services/device-more.api';
import {
  deviceLocationPanelApi,
  type LastKnownLocation,
} from '@/features/devices/services/device-location-panel.api';
import {
  backupApi,
  type DeviceBackup,
} from '@/features/backups/services/backup.api';
import {recoveryApi} from '@/features/recovery/services/recovery.api';
import type {RegisterDevicePayload} from '@/features/devices/types/device.types';
import {toast} from 'sonner';
import {useI18n} from '@/components/i18n-provider';

type DashboardDevice = {
  id: string;
  name: string;
  type: string;
  model: string;
  platform: string;
  osVersion?: string;
  status: string;
  trustStatus?: string;
  protected: boolean;
  backupEnabled: boolean;
  lastBackupAt?: string;
  backupSizeBytes: number;
  lastSeenAt?: string;
  location: string;
  battery?: number;
  lostMode: boolean;
  recoveryCaseId?: string;
  storageUsedGb: number;
  storageTotalGb: number;
  serialNumber?: string;
  imei?: string;
};

const panel =
  'rounded-xl border border-[#17304f] bg-gradient-to-br from-[#0b1a2d] to-[#071321] shadow-[0_12px_34px_rgba(0,0,0,.22)]';
const selectClass =
  'h-10 rounded-lg border border-[#294260] bg-[#071321] px-3 text-xs text-white outline-none xl:h-9';

export default function MyDevicesPage() {
  const {t} = useI18n();
  const [devices, setDevices] = useState<DashboardDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [registerOpen, setRegisterOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeCode, setWipeCode] = useState('');
  const [details, setDetails] = useState<any>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [type, setType] = useState('ALL');
  const [platform, setPlatform] = useState('ALL');
  const [protectedOnly, setProtectedOnly] = useState(false);
  const [backupOnly, setBackupOnly] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(8);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [deviceResult, locationResult, backupResult, caseResult] =
        await Promise.allSettled([
          deviceApi.list(),
          deviceLocationPanelApi.list(),
          backupApi.list(),
          recoveryApi.listCases(),
        ]);
      if (deviceResult.status !== 'fulfilled') throw deviceResult.reason;
      const rawDevices = Array.isArray(deviceResult.value)
        ? deviceResult.value
        : [];
      const locations: LastKnownLocation[] =
        locationResult.status === 'fulfilled' ? locationResult.value : [];
      const backups: DeviceBackup[] =
        backupResult.status === 'fulfilled' ? backupResult.value : [];
      const cases: any[] =
        caseResult.status === 'fulfilled' ? caseResult.value : [];
      const mapped = rawDevices.map((raw: any): DashboardDevice => {
        const location = locations.find(item => item.deviceId === raw.id);
        const completed = backups
          .filter(
            item => item.deviceId === raw.id && item.status === 'COMPLETED',
          )
          .sort(
            (a, b) =>
              Date.parse(b.completedAt || b.createdAt) -
              Date.parse(a.completedAt || a.createdAt),
          )[0];
        const activeCase = cases.find(
          item =>
            item.deviceId === raw.id &&
            !['CLOSED', 'RECOVERED'].includes(
              String(item.status).toUpperCase(),
            ),
        );
        return {
          id: String(raw.id),
          name: raw.name || 'Unnamed device',
          type: String(raw.type || 'OTHER').toUpperCase(),
          model: raw.model || raw.modelNumber || 'Unknown model',
          platform: raw.osFamily || raw.platform || platformForType(raw.type),
          osVersion: raw.osVersion,
          status: String(raw.status || 'OFFLINE').toUpperCase(),
          trustStatus: raw.trustStatus,
          protected: Boolean(
            raw.wipeProtectionEnabled &&
              raw.factoryResetProtectionEnabled &&
              raw.remoteLockEnabled &&
              raw.monitoringEnabled,
          ),
          backupEnabled: Boolean(completed),
          lastBackupAt: completed?.completedAt || completed?.createdAt,
          backupSizeBytes: Number(completed?.sizeBytes || 0),
          lastSeenAt: location?.recordedAt || raw.lastSyncAt,
          location: location?.address || raw.location || 'Location unavailable',
          battery: location?.battery,
          lostMode:
            String(activeCase?.status || '').toUpperCase() ===
            'LOST_MODE_ACTIVE',
          recoveryCaseId: activeCase?.id,
          storageUsedGb: Number(raw.storageUsedGb || 0),
          storageTotalGb: Number(raw.storageTotalGb || 0),
          serialNumber: raw.serialNumber,
          imei: raw.imei,
        };
      });
      setDevices(mapped);
      setSelectedId(current =>
        current && mapped.some(item => item.id === current)
          ? current
          : mapped[0]?.id || null,
      );
    } catch (error: any) {
      toast.error(error?.message || t('m.myDevicesScreen.unableToLoadDevices'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    const eventSource = new EventSource('/api/events', {withCredentials: true});
    const refresh = () => void load();
    const events = [
      'device.created',
      'device.updated',
      'device.registration.updated',
      'ownership.document.created',
      'ownership.document.updated',
      'backup.updated',
      'recovery.updated',
    ];
    events.forEach(name => eventSource.addEventListener(name, refresh));
    return () => eventSource.close();
  }, [load]);
  // On tall screens the table has room for more rows, so start at 10 per page (the selector still offers 8, 10 and 20).
  useEffect(() => {
    if (window.innerHeight >= 1000) setLimit(10);
  }, []);
  useEffect(() => {
    setPage(1);
  }, [query, status, type, platform, protectedOnly, backupOnly, limit]);

  const selected = devices.find(item => item.id === selectedId) || null;
  const types = useMemo(
    () => [...new Set(devices.map(item => item.type))],
    [devices],
  );
  const platforms = useMemo(
    () => [...new Set(devices.map(item => item.platform))],
    [devices],
  );
  const filtered = useMemo(
    () =>
      devices.filter(device => {
        const needle = query.trim().toLowerCase();
        return (
          (!needle ||
            [
              device.name,
              device.model,
              device.type,
              device.platform,
              device.location,
            ]
              .join(' ')
              .toLowerCase()
              .includes(needle)) &&
          (status === 'ALL' ||
            (status === 'LOST' ? device.lostMode : device.status === status)) &&
          (type === 'ALL' || device.type === type) &&
          (platform === 'ALL' || device.platform === platform) &&
          (!protectedOnly || device.protected) &&
          (!backupOnly || device.backupEnabled)
        );
      }),
    [devices, query, status, type, platform, protectedOnly, backupOnly],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / limit));
  const visible = filtered.slice((page - 1) * limit, page * limit);
  const stats = useMemo(
    () => ({
      total: devices.length,
      online: devices.filter(item => item.status === 'ONLINE').length,
      offline: devices.filter(
        item => !['ONLINE', 'LOCKED'].includes(item.status),
      ).length,
      lost: devices.filter(item => item.lostMode).length,
      locked: devices.filter(item => item.status === 'LOCKED').length,
      backups: devices.filter(item => item.backupEnabled).length,
      secure: devices.every(
        item => item.protected && !['COMPROMISED'].includes(item.status),
      ),
    }),
    [devices],
  );

  async function register(payload: RegisterDevicePayload) {
    setBusy('register');
    try {
      await deviceApi.register(payload);
      toast.success(t('web.devices.deviceRegisteredSuccessfully'));
      await load();
    } catch (error: any) {
      toast.error(error?.message || t('web.devices.unableToRegisterDevice'));
      throw error;
    } finally {
      setBusy('');
    }
  }

  async function action(
    kind: string,
    target: DashboardDevice | null = selected,
  ) {
    if (!target) return toast.error(t('web.devices.selectADeviceFirst'));
    setBusy(kind);
    try {
      if (kind === 'lock')
        await deviceMoreApi.lock(target.id, {
          requirePin: true,
          triggerLostMode: false,
        });
      if (kind === 'sound')
        await deviceMoreApi.playSiren(target.id, {durationSeconds: 30});
      if (kind === 'backup')
        await deviceMoreApi.backupNow(target.id, {backupType: 'INCREMENTAL'});
      if (kind === 'scan') await deviceMoreApi.securityScan(target.id, 'FULL');
      if (kind === 'lost') {
        if (target.lostMode && target.recoveryCaseId)
          await recoveryApi.stopLostMode(target.recoveryCaseId, {
            reason: 'Disabled from My Devices',
          });
        else {
          const caseId =
            target.recoveryCaseId ||
            (
              await recoveryApi.reportMissing({
                deviceId: target.id,
                type: 'MISSING',
                description: t('web.devices.lostModeStartedFromMy'),
              })
            )?.id;
          if (!caseId) throw new Error(t('web.devices.unableToCreateRecoveryCase'));
          await recoveryApi.activateLostMode(caseId, {
            lockDevice: true,
            continuousLocation: true,
            preserveBackup: true,
          });
        }
      }
      const labels: Record<string, string> = {
        lock: t('web.devices.remoteLockQueued'),
        sound: t('web.devices.soundCommandQueued'),
        backup: t('web.devices.encryptedBackupQueued'),
        scan: t('web.devices.fullSecurityScanQueued'),
        lost: target.lostMode ? t('web.devices.lostModeDisabled') : t('m.myDevicesScreen.lostModeActivated'),
      };
      toast.success(`${labels[kind]} for ${target.name}`);
      await load();
    } catch (error: any) {
      toast.error(error?.message || t('web.devices.deviceActionFailed'));
    } finally {
      setBusy('');
    }
  }

  async function openInfo(target: DashboardDevice) {
    setSelectedId(target.id);
    setInfoOpen(true);
    setDetails(null);
    try {
      setDetails(await deviceMoreApi.details(target.id));
    } catch {
      setDetails(null);
    }
  }

  async function wipe() {
    if (!selected || !wipeCode.trim())
      return toast.error(t('web.devices.enterTheVerificationCode'));
    setBusy('wipe');
    try {
      await deviceMoreApi.wipe(selected.id, {
        verificationCode: wipeCode.trim(),
      });
      toast.success(`Remote wipe queued for ${selected.name}`);
      setWipeOpen(false);
      setWipeCode('');
      await load();
    } catch (error: any) {
      toast.error(error?.message || t('web.devices.unableToQueueWipe'));
    } finally {
      setBusy('');
    }
  }

  return (
    <AppShell
      backgroundClassName="bg-[#020b17] text-white"
      contentClassName="flex w-full flex-col gap-4 p-4 md:p-6 xl:h-screen xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between xl:shrink-0 xl:gap-3">
        <div className="flex items-center gap-4 xl:gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-blue-600/15 text-blue-400 xl:h-9 xl:w-9">
            <Smartphone size={27} />
          </div>
          <div>
            <h1 className="text-2xl font-black md:text-3xl xl:text-xl">{t('nav.devices')}</h1>
            <p className="mt-1 text-xs text-slate-300 xl:mt-0">
              {t('web.devices.registerMonitorProtectLockAnd')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 xl:gap-3">
          <div className="hidden items-center gap-3 rounded-xl border border-emerald-500/10 bg-emerald-500/5 px-4 py-2.5 sm:flex xl:px-3 xl:py-1">
            <ShieldCheck
              className={stats.secure ? 'text-emerald-400' : 'text-amber-400'}
            />
            <div>
              <p className="text-xs font-bold">
                {stats.secure ? t('web.protection.allSystemsSecure') : t('web.devices.reviewProtection')}
              </p>
              <p className="text-[10px] text-slate-400">
                {stats.secure
                  ? t('web.protection.noActiveThreats')
                  : t('web.devices.protectionActionRequired')}
              </p>
            </div>
          </div>
          <Link href="/activity" aria-label={t('web.devices.activity')}>
            <Bell size={19} />
          </Link>
          <Link href="/support" aria-label={t('web.dashboard.help')}>
            <CircleHelp size={19} />
          </Link>
          <Link href="/settings" aria-label={t('nav.settings')}>
            <Settings size={19} />
          </Link>
          <button
            onClick={() => setRegisterOpen(true)}
            className="flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-5 text-sm font-bold hover:bg-blue-500 xl:h-8 xl:px-3 xl:text-xs">
            <Plus size={18} /> {t('web.devices.registerNewDevice')}
          </button>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:shrink-0 xl:grid-cols-6 xl:gap-2.5">
        <Stat
          icon={<Smartphone />}
          label={t('web.devices.totalDevices')}
          value={stats.total}
          note={t('web.devices.allRegisteredDevices')}
          tone="blue"
        />
        <Stat
          icon={<ShieldCheck />}
          label={t('web.dashboard.online')}
          value={stats.online}
          note={t('web.devices.currentlyOnline')}
          tone="green"
        />
        <Stat
          icon={<Laptop />}
          label={t('web.dashboard.offline')}
          value={stats.offline}
          note={t('web.devices.notSeenRecently')}
          tone="slate"
        />
        <Stat
          icon={<Lock />}
          label={t('web.devices.lostModeActive')}
          value={stats.lost}
          note={t('web.devices.protectionEnabled')}
          tone="orange"
        />
        <Stat
          icon={<Lock />}
          label={t('web.deviceListPanel.locked')}
          value={stats.locked}
          note={t('web.devices.remotelyLocked')}
          tone="red"
        />
        <Stat
          icon={<Cloud />}
          label={t('web.devices.backupEnabled')}
          value={stats.backups}
          note={t('web.devices.backupsAvailable')}
          tone="purple"
        />
      </section>

      <div className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-3 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-h-0 min-w-0 flex-col gap-3 xl:gap-2.5">
          <section className={`${panel} flex flex-col gap-2 p-3 lg:flex-row xl:shrink-0 xl:p-2`}>
            <label className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-[#294260] bg-[#050e1a] px-3">
              <Search size={17} className="text-slate-500" />
              <input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t('web.devices.searchDevicesByNameModel')}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none xl:h-9"
              />
            </label>
            <Select
              value={status}
              setValue={setStatus}
              label={t('web.files.allStatus')}
              options={['ONLINE', 'OFFLINE', 'LOCKED', 'LOST']}
            />
            <Select
              value={type}
              setValue={setType}
              label={t('web.files.allTypes')}
              options={types}
            />
            <Select
              value={platform}
              setValue={setPlatform}
              label={t('web.devices.allPlatforms')}
              options={platforms}
            />
            <button
              onClick={() => setMoreFilters(value => !value)}
              className={`flex h-10 items-center justify-center gap-2 rounded-lg border border-[#294260] px-4 text-xs xl:h-9 ${
                moreFilters ? 'bg-blue-600' : 'bg-[#071321]'
              }`}>
              <Filter size={15} /> {t('web.devices.moreFilters')} <ChevronDown size={13} />
            </button>
          </section>
          {moreFilters && (
            <section
              className={`${panel} flex flex-wrap items-center gap-5 px-4 py-3 text-xs xl:shrink-0 xl:py-2`}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={protectedOnly}
                  onChange={event => setProtectedOnly(event.target.checked)}
                />{' '}
                {t('web.devices.protectedDevicesOnly')}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={backupOnly}
                  onChange={event => setBackupOnly(event.target.checked)}
                />{' '}
                {t('web.devices.backupEnabledOnly')}
              </label>
              <button
                onClick={() => {
                  setQuery('');
                  setStatus('ALL');
                  setType('ALL');
                  setPlatform('ALL');
                  setProtectedOnly(false);
                  setBackupOnly(false);
                }}
                className="ml-auto text-blue-400">
                {t('web.devices.clearAllFilters')}
              </button>
            </section>
          )}

          <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1`}>
            <div className="flex items-center justify-between px-5 py-4 xl:shrink-0 xl:py-2">
              <h2 className="font-bold">{t('web.devices.devices')}{filtered.length})</h2>
              {loading && (
                <Loader2 className="animate-spin text-blue-400" size={18} />
              )}
            </div>
            <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
              <table className="w-full min-w-225 text-left text-xs xl:min-w-0">
                <thead className="sticky top-0 z-10 border-y border-[#17304f] bg-[#071422] text-slate-400">
                  <tr>
                    <th className="px-5 py-3 xl:px-3 xl:py-1.5">{t('web.dashboard.device')}</th>
                    <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.advanced.status')}</th>
                    <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.dashboard.protection')}</th>
                    <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.advanced.lastSeen')}</th>
                    <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.backendControls.backup')}</th>
                    <th className="px-3 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{t('web.devices.location')}</th>
                    <th className="px-5 py-3 text-right xl:px-3 xl:py-1.5">{t('web.advanced.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#142840]">
                  {visible.map(device => (
                    <DeviceRow
                      key={device.id}
                      device={device}
                      active={selectedId === device.id}
                      select={() => setSelectedId(device.id)}
                      lock={() => void action('lock', device)}
                      info={() => void openInfo(device)}
                      busy={busy}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {!loading && !visible.length && (
              <div className="py-16 text-center xl:py-8">
                <HardDrive className="mx-auto text-slate-600" size={38} />
                <p className="mt-3 font-semibold">{t('web.devices.noDevicesFound')}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('web.devices.registerADeviceOrAdjust')}
                </p>
              </div>
            )}
            <div className="flex flex-col items-center justify-between gap-3 border-t border-[#17304f] px-5 py-4 text-xs text-slate-300 sm:flex-row xl:shrink-0 xl:py-2">
              <p>
                {t('web.activity.showing')} {filtered.length ? (page - 1) * limit + 1 : 0} to{' '}
                {Math.min(page * limit, filtered.length)} of {filtered.length}{' '}
                devices
              </p>
              <div className="flex items-center gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage(value => Math.max(1, value - 1))}
                  className="rounded border border-[#294260] p-2 disabled:opacity-30">
                  <ChevronLeft size={14} />
                </button>
                <span className="grid h-8 min-w-8 place-items-center rounded bg-blue-600 px-2 font-bold">
                  {page}
                </span>
                <span className="text-slate-500">/ {pages}</span>
                <button
                  disabled={page >= pages}
                  onClick={() => setPage(value => Math.min(pages, value + 1))}
                  className="rounded border border-[#294260] p-2 disabled:opacity-30">
                  <ChevronRight size={14} />
                </button>
                <select
                  value={limit}
                  onChange={event => setLimit(Number(event.target.value))}
                  className="ml-2 h-8 rounded border border-[#294260] bg-[#071321] px-2">
                  <option value={8}>{t('web.devices.8Page')}</option>
                  <option value={10}>{t('web.files.10Page')}</option>
                  <option value={20}>{t('web.files.20Page')}</option>
                </select>
              </div>
            </div>
          </section>
        </div>

        <aside className="flex min-h-0 flex-col gap-3 xl:gap-2.5">
          <div className="xl:min-h-0 xl:flex-1">
            <LastKnownLocationsPanel />
          </div>
          <section className={`${panel} p-4 xl:shrink-0 xl:p-3`}>
            <h2 className="font-bold">{t('web.dashboard.quickActions')}</h2>
            <p className="mt-1 truncate text-[10px] text-slate-400">
              {selected
                ? `Selected: ${selected.name}`
                : t('web.devices.selectADeviceToManage')}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2 xl:mt-2 xl:gap-1.5">
              <Quick
                icon={<Lock />}
                label={t('web.advanced.lockDevice2')}
                disabled={
                  !selected || selected.status === 'LOCKED' || Boolean(busy)
                }
                onClick={() => void action('lock')}
              />
              <Quick
                icon={<Trash2 />}
                label={t('web.protection.wipeDevice')}
                danger
                disabled={!selected || Boolean(busy)}
                onClick={() => setWipeOpen(true)}
              />
              <Quick
                icon={<Lock />}
                label={selected?.lostMode ? t('web.devices.disableLost') : t('web.deviceListPanel.lostMode')}
                amber
                disabled={!selected || Boolean(busy)}
                onClick={() => void action('lost')}
              />
              <Quick
                icon={<Volume2 />}
                label={t('web.caseOverview.playSound')}
                purple
                disabled={!selected || Boolean(busy)}
                onClick={() => void action('sound')}
              />
              <Quick
                icon={<Cloud />}
                label={t('web.protection.backupNow')}
                cyan
                disabled={!selected || Boolean(busy)}
                onClick={() => void action('backup')}
              />
              <Quick
                icon={<CircleHelp />}
                label={t('web.devices.deviceInfo')}
                disabled={!selected}
                onClick={() => selected && void openInfo(selected)}
              />
            </div>
            <button
              disabled={!selected || Boolean(busy)}
              onClick={() => void action('scan')}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-[#294260] bg-[#091727] py-3 text-xs font-semibold hover:bg-[#10243d] disabled:opacity-35 xl:mt-1.5 xl:py-1.5">
              {busy === 'scan' ? (
                <Loader2 className="animate-spin" size={16} />
              ) : (
                <Shield size={16} className="text-blue-400" />
              )}{' '}
              {t('web.devices.scanForThreats')}
            </button>
          </section>
        </aside>
      </div>

      <footer
        className={`${panel} flex flex-col items-center justify-between gap-3 px-5 py-4 text-xs text-slate-400 sm:flex-row xl:shrink-0 xl:px-4 xl:py-1.5 xl:text-[11px]`}>
        <p className="flex items-center gap-2">
          <ShieldCheck size={16} className="text-blue-400" /> {t('web.devices.allDevicesAreEncryptedAnd')}
        </p>
        <p>
          {t('web.settings.needHelp')}{' '}
          <Link href="/support" className="font-semibold text-blue-400">
            {t('web.settings.visitSupportCenter')}
          </Link>
        </p>
      </footer>

      <RegisterDeviceModal
        open={registerOpen}
        onOpenChange={setRegisterOpen}
        onSubmit={register}
      />
      {infoOpen && selected && (
        <Modal close={() => setInfoOpen(false)} title={selected.name}>
          <div className="grid grid-cols-2 gap-3 text-xs">
            {[
              ['Model', selected.model],
              ['Platform', `${selected.platform} ${selected.osVersion || ''}`],
              ['Status', selected.status],
              ['Trust', selected.trustStatus || 'Pending'],
              [
                'Battery',
                selected.battery === undefined
                  ? 'Unknown'
                  : `${selected.battery}%`,
              ],
              ['Location', selected.location],
              [
                'Storage',
                `${selected.storageUsedGb} / ${selected.storageTotalGb} GB`,
              ],
              [
                'Serial',
                selected.serialNumber || selected.imei || 'Not provided',
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-[#091727] p-3">
                <p className="text-slate-500">{label}</p>
                <p className="mt-1 break-words font-semibold">
                  {String(value)}
                </p>
              </div>
            ))}
          </div>
          {details && (
            <RegistrationMetadataPanel metadata={details.registrationMetadata} />
          )}
          <OwnershipParityPanel deviceId={selected.id} />
        </Modal>
      )}
      {wipeOpen && selected && (
        <Modal
          close={() => {
            setWipeOpen(false);
            setWipeCode('');
          }}
          title={`Wipe ${selected.name}`}>
          <p className="text-xs leading-5 text-slate-400">
            {t('web.devices.remoteWipeIsDestructiveAnd')}
          </p>
          <input
            value={wipeCode}
            onChange={event => setWipeCode(event.target.value)}
            placeholder={t('web.devices.verificationCode')}
            className="h-11 w-full rounded-lg border border-rose-500/30 bg-[#050e1a] px-3 text-sm outline-none"
          />
          <div className="flex justify-end gap-3">
            <button
              onClick={() => setWipeOpen(false)}
              className="rounded-lg border border-[#294260] px-4 py-2 text-sm">
              {t('web.advanced.cancel')}
            </button>
            <button
              disabled={!wipeCode.trim() || busy === 'wipe'}
              onClick={() => void wipe()}
              className="flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold disabled:opacity-35">
              {busy === 'wipe' && (
                <Loader2 className="animate-spin" size={15} />
              )}{' '}
              {t('web.devices.queueRemoteWipe')}
            </button>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

function Stat({
  icon,
  label,
  value,
  note,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  note: string;
  tone: string;
}) {
  const colors: Record<string, string> = {
    blue: 'text-blue-400 bg-blue-500/10 border-blue-500/25',
    green: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
    slate: 'text-slate-300 bg-slate-500/10 border-slate-500/25',
    orange: 'text-orange-400 bg-orange-500/10 border-orange-500/25',
    red: 'text-rose-400 bg-rose-500/10 border-rose-500/25',
    purple: 'text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/25',
  };
  return (
    <article className={`${panel} p-4 xl:px-3 xl:py-2`}>
      <div className="flex items-center gap-3 xl:gap-2.5">
        <div
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border xl:h-8 xl:w-8 ${colors[tone]}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold">{label}</p>
          <p className="mt-1 text-2xl font-black xl:mt-0 xl:text-xl xl:leading-tight">{value}</p>
        </div>
      </div>
      <p className="mt-3 truncate text-[10px] text-slate-400 xl:mt-1">{note}</p>
    </article>
  );
}
function Select({
  value,
  setValue,
  label,
  options,
}: {
  value: string;
  setValue: (value: string) => void;
  label: string;
  options: string[];
}) {
  return (
    <select
      value={value}
      onChange={event => setValue(event.target.value)}
      className={selectClass}>
      <option value="ALL">{label}</option>
      {options.map(option => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}
function DeviceRow({
  device,
  active,
  select,
  lock,
  info,
  busy,
}: {
  device: DashboardDevice;
  active: boolean;
  select: () => void;
  lock: () => void;
  info: () => void;
  busy: string;
}) {
  const {t} = useI18n();
  return (
    <tr
      onClick={select}
      className={`cursor-pointer hover:bg-blue-500/5 ${
        active ? 'bg-blue-500/[.06]' : ''
      }`}>
      <td className="px-5 py-3 xl:px-3 xl:py-1.5">
        <div className="flex items-center gap-3 xl:gap-2">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#284360] bg-[#10243c] text-blue-300">
            {device.type === 'PHONE' || device.type === 'TABLET' ? (
              <Smartphone size={17} />
            ) : device.type === 'LAPTOP' ? (
              <Laptop size={17} />
            ) : (
              <Monitor size={17} />
            )}
          </div>
          <div>
            <p className="max-w-52 truncate font-semibold xl:max-w-36 2xl:max-w-52">{device.name}</p>
            <p className="mt-1 max-w-52 truncate text-[10px] text-slate-500 xl:mt-0 xl:max-w-36 2xl:max-w-52">
              {device.model} · {device.platform} {device.osVersion}
            </p>
          </div>
        </div>
      </td>
      <td className="px-3 py-3 xl:px-2 xl:py-1.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-bold ${statusTone(
            device,
          )}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {device.lostMode ? t('web.devices.lostMode') : device.status}
        </span>
      </td>
      <td className="px-3 py-3 xl:px-2 xl:py-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] ${
            device.protected
              ? 'bg-emerald-500/10 text-emerald-400'
              : 'bg-amber-500/10 text-amber-400'
          }`}>
          <ShieldCheck size={12} />
          {device.protected ? t('web.advanced.protected') : t('web.devices.review')}
        </span>
      </td>
      <td className="px-3 py-3 xl:px-2 xl:py-1.5">{relative(device.lastSeenAt)}</td>
      <td className="px-3 py-3 xl:px-2 xl:py-1.5">
        <p>
          {device.lastBackupAt
            ? relative(device.lastBackupAt)
            : t('web.devices.notBackedUp')}
        </p>
        <p className="mt-1 text-[10px] text-slate-500">
          {formatBytes(device.backupSizeBytes)}
        </p>
      </td>
      <td className="px-3 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">
        <p className="max-w-44 truncate">{device.location}</p>
        <p className="mt-1 text-[10px] text-slate-500">
          {device.battery === undefined ? '' : `${device.battery}% battery`}
        </p>
      </td>
      <td className="px-5 py-3 xl:px-3 xl:py-1.5">
        <div className="flex justify-end gap-1">
          <button
            title={t('web.advanced.lockDevice')}
            disabled={device.status === 'LOCKED' || Boolean(busy)}
            onClick={event => {
              event.stopPropagation();
              lock();
            }}
            className="rounded p-2 hover:bg-white/10 disabled:opacity-30 xl:p-1.5">
            <Lock size={15} />
          </button>
          <button
            title={t('web.devices.deviceInformation')}
            onClick={event => {
              event.stopPropagation();
              info();
            }}
            className="rounded bg-[#10243c] p-2 hover:bg-[#173452] xl:p-1.5">
            <MoreHorizontal size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
}
function Quick({
  icon,
  label,
  onClick,
  disabled,
  danger,
  amber,
  purple,
  cyan,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  amber?: boolean;
  purple?: boolean;
  cyan?: boolean;
}) {
  const tone = danger
    ? 'text-rose-400'
    : amber
    ? 'text-amber-400'
    : purple
    ? 'text-fuchsia-400'
    : cyan
    ? 'text-cyan-400'
    : 'text-blue-300';
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-18 flex-col items-center justify-center gap-2 rounded-lg border border-[#294260] bg-[#091727] p-2 text-[10px] font-semibold hover:bg-[#10243d] disabled:opacity-35 xl:min-h-12 xl:gap-1 xl:p-1">
      <span className={tone}>{icon}</span>
      {label}
    </button>
  );
}
function Modal({
  close,
  title,
  children,
}: {
  close: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm">
      <div
        className={`${panel} max-h-[90vh] w-full max-w-lg overflow-y-auto p-6`}>
        <div className="mb-5 flex items-start justify-between">
          <h2 className="text-xl font-black">{title}</h2>
          <button onClick={close}>
            <X size={19} />
          </button>
        </div>
        <div className="space-y-4">{children}</div>
      </div>
    </div>
  );
}
function platformForType(type: unknown) {
  const value = String(type || '').toUpperCase();
  return value === 'PHONE' || value === 'TABLET'
    ? 'Mobile'
    : value === 'LAPTOP' || value === 'DESKTOP'
    ? 'Desktop'
    : 'Other';
}
function statusTone(device: DashboardDevice) {
  if (device.lostMode)
    return 'text-amber-400 bg-amber-500/10 border-amber-500/20';
  if (device.status === 'ONLINE')
    return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
  if (device.status === 'LOCKED')
    return 'text-rose-400 bg-rose-500/10 border-rose-500/20';
  return 'text-slate-400 bg-slate-500/10 border-slate-500/20';
}
function relative(value?: string) {
  if (!value) return 'Unknown';
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} day${hours >= 48 ? 's' : ''} ago`;
}
function formatBytes(value: number) {
  if (!value) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(value) / Math.log(1024)),
  );
  return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${
    units[index]
  }`;
}

'use client';

import {useCallback, useEffect, useMemo, useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  ArchiveRestore,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Crown,
  Database,
  HardDrive,
  HelpCircle,
  Laptop,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  Users,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {NotificationBell} from '@/components/notification-bell';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {getCurrentUser} from '@/lib/current-user';
import {buildLiveEventStreamUrl, liveRequest} from '@/lib/live-api-client';
import {getCurrentUserId} from '@/features/devices/services/device-api-client';
import {accuracyMeters, isValidCoordinate} from '@/lib/map-utils';
import {getEntitlements, type EntitlementsResponse} from '@/lib/entitlements';
import type {BackupReadiness, BackupStorageUsage, DeviceBackup} from '@/features/backups/services/backup.api';
import {useI18n} from '@/components/i18n-provider';
import {DeviceImage, deviceCategory} from '@/components/device-image';
import {DashboardDeviceActions} from '@/features/protection/DashboardDeviceActions';

const DeviceMap = dynamic(
  () => import('./device-map').then(module => module.DeviceMap),
  {ssr: false, loading: () => <div className="grid h-full min-h-[120px] place-items-center bg-[#071a31] text-sm text-slate-400">Loading live device map...</div>},
);

const panel = 'rounded-xl border border-[#1d3a5b] bg-[#071a31]/90 shadow-[0_16px_40px_rgba(0,0,0,.16)]';

type ApiDevice = {
  id: string;
  name: string;
  type?: string;
  model?: string;
  os_family?: string;
  osFamily?: string;
  os_version?: string;
  osVersion?: string;
  status?: string;
  trust_status?: string;
  trustStatus?: string;
  storageUsedGb?: number;
  storageTotalGb?: number;
  lastSyncAt?: string;
  updatedAt?: string;
  remoteLockEnabled?: boolean;
};

type LocationRow = {
  deviceId: string;
  lat: number;
  lng: number;
  address?: string;
  city?: string;
  accuracy?: number;
  recordedAt?: string;
  freshness?: 'recent' | 'stale' | 'unavailable';
};

type ActivityRow = {
  id: string;
  type: string;
  title: string;
  description: string;
  severity: string;
  createdAt: string;
};

type DashboardData = {
  devices: ApiDevice[];
  locations: LocationRow[];
  backups: DeviceBackup[];
  usage: BackupStorageUsage | null;
  readiness: BackupReadiness | null;
  recoveryCases: unknown[];
  activity: ActivityRow[];
  entitlements: EntitlementsResponse | null;
};

const emptyData: DashboardData = {
  devices: [], locations: [], backups: [], usage: null, readiness: null,
  recoveryCases: [], activity: [], entitlements: null,
};

function relativeTime(value?: string | null) {
  if (!value) return 'Never';
  const diff = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function formatBytes(value: number) {
  const gb = Number(value || 0) / 1024 / 1024 / 1024;
  return gb < 1 ? `${(gb * 1024).toFixed(1)} MB` : `${gb.toFixed(1)} GB`;
}

export default function DashboardPage() {
  const {t} = useI18n();
  const currentUser = getCurrentUser();
  const [data, setData] = useState<DashboardData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage('');
    const results = await Promise.allSettled([
      liveRequest<ApiDevice[]>('/devices'),
      liveRequest<LocationRow[]>('/devices/location/latest'),
      liveRequest<DeviceBackup[]>('/backups'),
      liveRequest<BackupStorageUsage>('/storage/usage'),
      liveRequest<BackupReadiness>('/backups/readiness'),
      liveRequest<unknown[]>('/recovery/cases'),
      liveRequest<{items?: ActivityRow[]}>('/mobile/activity'),
      getEntitlements(),
    ]);
    const value = <T,>(index: number, fallback: T): T =>
      results[index]?.status === 'fulfilled'
        ? (results[index] as PromiseFulfilledResult<T>).value
        : fallback;
    setData({
      devices: value(0, []),
      locations: value(1, []),
      backups: value(2, []),
      usage: value(3, null),
      readiness: value(4, null),
      recoveryCases: value(5, []),
      activity: value<{items?: ActivityRow[]}>(6, {}).items || [],
      entitlements: value(7, null),
    });
    const failures = results.filter(result => result.status === 'rejected').length;
    setMessage(failures ? `${failures} live dashboard service${failures === 1 ? '' : 's'} could not be refreshed.` : t('web.dashboard.dashboardSynchronizedWithAllBackend'));
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // Live positions: the same server-sent stream My Devices and Recovery use, so a marker moves as soon as the phone reports.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    const source = new EventSource(buildLiveEventStreamUrl('/devices/location/stream', {userId: getCurrentUserId()}));
    source.onmessage = event => {
      try {
        const point = JSON.parse(event.data || '{}');
        if (!point.deviceId || !isValidCoordinate(point.lat, point.lng)) return;
        const recordedAt = point.updatedAt || point.recordedAt || new Date().toISOString();
        setData(current => {
          const existing = current.locations.find(row => row.deviceId === point.deviceId);
          if (existing?.recordedAt && new Date(existing.recordedAt).getTime() > new Date(recordedAt).getTime()) return current;
          const next: LocationRow = {...existing, deviceId: point.deviceId, lat: Number(point.lat), lng: Number(point.lng), accuracy: accuracyMeters(point.accuracy) ?? existing?.accuracy, recordedAt};
          return {...current, locations: [next, ...current.locations.filter(row => row.deviceId !== point.deviceId)]};
        });
      } catch {
        // Ignore malformed packets; the 60 second refresh still reconciles.
      }
    };
    return () => source.close();
  }, []);

  const planId = String(data.entitlements?.plan?.id || 'free').toLowerCase();
  const planLabel = `${planId.charAt(0).toUpperCase()}${planId.slice(1)} Plan`;
  const deviceLimit = data.entitlements?.limits?.devices;
  const storageTotal = data.usage?.totalBytes || 0;
  const storageUsed = data.usage?.usedBytes || 0;
  const storagePercent = storageTotal ? Math.min(100, Math.round(storageUsed / storageTotal * 100)) : 0;
  const onlineDevices = data.devices.filter(device => ['ONLINE','SYNCING','LOCKED'].includes(String(device.status || '').toUpperCase()));
  const protectionScore = data.readiness?.score || 0;
  const locationByDevice = useMemo(() => new Map(data.locations.map(location => [location.deviceId, location])), [data.locations]);
  // Only devices that have actually reported a position are plotted. (This used to invent coordinates for the rest.)
  const mapDevices = data.devices.flatMap((device, index) => {
    const location = locationByDevice.get(device.id);
    if (!location || !isValidCoordinate(location.lat, location.lng)) return [];
    return [{
      id: device.id,
      name: device.name,
      status: ['ONLINE','SYNCING','LOCKED'].includes(String(device.status || '').toUpperCase()) ? 'Healthy' as const : 'Warning' as const,
      location: location.address || location.city || `${Number(location.lat).toFixed(4)}, ${Number(location.lng).toFixed(4)}`,
      lastSeen: relativeTime(location.recordedAt),
      recordedAt: location.recordedAt,
      freshness: location.freshness,
      accuracy: accuracyMeters(location.accuracy),
      lat: Number(location.lat),
      lng: Number(location.lng),
      markerColor: ['#22c55e','#3b82f6','#eab308','#a855f7'][index % 4],
    }];
  });
  const deviceNames = useMemo(() => new Map(data.devices.map(device => [device.id, device.name])), [data.devices]);

  // Desktop (xl and up): the workspace is one screen. The shell is exactly viewport height, the three panel rows share what is left, and a
  // panel that has more rows than fit scrolls inside itself. Below xl the page keeps its normal stacked, scrolling layout.
  return (
    <AppShell backgroundClassName="bg-[#031225] text-white" contentClassName="mx-auto flex max-w-[1650px] flex-col gap-3 p-4 md:px-7 md:py-5 xl:h-screen xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-black tracking-tight xl:text-2xl">{t('nav.dashboard')}</h1>
          <p className="mt-1 text-sm text-slate-300 xl:mt-0 xl:text-xs">{t('web.dashboard.welcomeBack')} <span className="font-semibold text-blue-400">{currentUser.fullName.split(' ')[0] || t('web.dashboard.user')}!</span> {t('web.dashboard.yourDigitalWorldIsProtected')}</p>
        </div>
        <div className="flex items-center gap-3 xl:gap-2.5">
          <Link href="/settings" className={`${panel} flex items-center gap-3 px-4 py-2.5 text-xs xl:gap-2 xl:px-3 xl:py-1.5 xl:text-[11px]`}><ShieldCheck className="h-5 w-5 text-green-400 xl:h-4 xl:w-4"/><span>{t('web.dashboard.accountSecurity')}<br/><b className="text-green-400">{protectionScore >= 80 ? t('web.dashboard.excellent') : protectionScore >= 50 ? t('web.backup.good') : t('web.backup.needsSetup')}</b></span></Link>
          <NotificationBell className="relative p-2 text-slate-300 xl:p-1" iconClassName="h-5 w-5 xl:h-4 xl:w-4"/>
          <Link href="/support" aria-label={t('web.dashboard.help')}><HelpCircle className="h-5 w-5 text-slate-300 xl:h-4 xl:w-4"/></Link>
          <Link href="/settings" aria-label={t('nav.settings')}><Settings className="h-5 w-5 text-slate-300 xl:h-4 xl:w-4"/></Link>
          <AddDeviceMenu label={t('web.advanced.addNewDevice')}/>
        </div>
      </header>

      {message && !message.startsWith('Dashboard synchronized') ? <div className="flex items-center justify-between rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-2.5 text-xs text-amber-200 xl:py-1.5"><span>{message}</span><button onClick={()=>void refresh()} disabled={loading} className="flex items-center gap-2 font-semibold"><RefreshCw className={`h-3.5 w-3.5 ${loading?'animate-spin':''}`}/>{loading?t('web.dashboard.refreshing'):t('web.advanced.refresh')}</button></div>:null}

      <section className={`${panel} grid gap-4 border-l-2 border-l-green-500 p-5 lg:grid-cols-[1fr_auto_auto_auto] lg:items-center xl:gap-3 xl:px-4 xl:py-2.5`}>
        <div className="flex items-start gap-4 xl:items-center xl:gap-3"><ShieldCheck className="h-9 w-9 text-green-400 xl:h-7 xl:w-7"/><div><h2 className="font-bold text-green-400 xl:text-sm">{protectionScore >= 70 ? t('web.dashboard.allSystemsSecure') : t('web.dashboard.protectionSetupNeedsAttention')}</h2><p className="mt-1 text-sm text-slate-300 xl:mt-0 xl:text-xs">{t('web.dashboard.yourAccountAndEnrolledDevices')}</p></div></div>
        <HealthFact label={t('web.dashboard.lastBackup')} value={relativeTime(data.readiness?.lastSuccessfulBackup)} icon={CloudUpload} href="/backup"/>
        <HealthFact label={t('web.dashboard.lastScan')} value={data.activity[0] ? relativeTime(data.activity[0].createdAt) : t('web.dashboard.noScanReported')} icon={ShieldCheck} href="/protection"/>
        <HealthFact label={t('web.dashboard.subscription')} value={planLabel} icon={Crown} href="/billing"/>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 xl:gap-2.5">
        <MetricCard icon={Smartphone} label={t('web.advanced.devicesRegistered')} value={String(data.devices.length)} helper={`of ${deviceLimit == null ? 'unlimited' : deviceLimit} limit`} progress={deviceLimit ? data.devices.length/deviceLimit*100 : 0} href="/devices"/>
        <MetricCard icon={ShieldCheck} label={t('web.backup.protectionStatus')} value={`${protectionScore}%`} helper={protectionScore >= 80 ? t('m.dashboardScreen.allGood') : t('web.dashboard.reviewRecommendations')} progress={protectionScore} tone="green" href="/protection"/>
        <MetricCard icon={Database} label={t('web.backup.storageUsed')} value={formatBytes(storageUsed)} helper={`of ${formatBytes(storageTotal)}`} progress={storagePercent} href="/billing"/>
        <MetricCard icon={CloudUpload} label={t('nav.backups')} value={String(data.backups.length)} helper={`Last: ${relativeTime(data.readiness?.lastSuccessfulBackup)}`} href="/backup"/>
        <MetricCard icon={TriangleAlert} label={t('web.advanced.recoveryCases')} value={String(data.recoveryCases.length)} helper={t('web.dashboard.activeCases')} href="/recovery"/>
        <MetricCard icon={Lock} label={t('web.dashboard.accountSecurity')} value={protectionScore >= 80 ? 'Excellent' : 'Review'} helper={t('web.dashboard.encryptedAccountControls')} dots={Math.max(1,Math.round(protectionScore/20))} href="/settings"/>
      </section>

      <section className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.3fr_1fr_1fr] xl:gap-3">
        <DevicesPanel devices={data.devices} onChanged={()=>void refresh()}/>
        <LocationsPanel locations={data.locations} mapDevices={mapDevices} deviceNames={deviceNames} />
        <ActivityPanel items={data.activity} />
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:shrink-0 xl:grid-cols-[1.05fr_.95fr_.9fr_1.05fr] xl:gap-3">
        <StoragePanel percent={storagePercent} used={storageUsed} total={storageTotal} plan={data.usage?.plan}/>
        <BackupSummary backups={data.backups} readiness={data.readiness}/>
        <QuickActions />
        <ProtectionFeatures score={protectionScore} backupReady={Boolean(data.readiness?.encryptionReady)} />
      </section>

      <footer className={`${panel} flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-slate-400 xl:shrink-0 xl:px-4 xl:py-1.5 xl:text-[11px]`}><p className="flex items-center gap-2"><Lock className="h-4 w-4 xl:h-3.5 xl:w-3.5"/>{t('web.dashboard.yourDataIsEncryptedWith')}</p><p><Link href="/settings" className="hover:text-white">{t('web.dashboard.privacyPolicy')}</Link> · <Link href="/support" className="hover:text-white">{t('web.dashboard.termsOfService')}</Link> {t('web.dashboard.v600')}</p></footer>
    </AppShell>
  );
}

function AddDeviceMenu({label}:{label:string}){
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    if(!open) return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape') setOpen(false);};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[open]);
  const items=[['Register this device','/register-device'],['Manage registered devices','/devices'],['Registration help','/support']] as const;
  return (
    <div className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold shadow-[0_8px_20px_rgba(37,99,235,.25)] hover:bg-blue-500 xl:h-8 xl:px-3 xl:text-xs"><Plus className="h-4 w-4"/>{label}<ChevronDown className={`h-3.5 w-3.5 transition ${open?'rotate-180':''}`}/></button>
      {open?<>
        <button type="button" aria-label="Close menu" tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={()=>setOpen(false)}/>
        <div role="menu" className="absolute right-0 z-40 mt-1 w-56 overflow-hidden rounded-lg border border-[#294866] bg-[#0a2039] text-xs shadow-xl">
          {items.map(([text,href])=><Link key={href} role="menuitem" href={href} onClick={()=>setOpen(false)} className="block px-3 py-2 text-slate-100 hover:bg-blue-600">{text}</Link>)}
        </div>
      </>:null}
    </div>
  );
}

function HealthFact({label,value,icon:Icon,href}:any){return <Link href={href} className="flex min-w-40 hover:text-blue-300 items-center gap-3 border-l border-[#1d3a5b] pl-5 xl:min-w-32 xl:gap-2 xl:pl-4"><Icon className="h-6 w-6 text-blue-400 xl:h-5 xl:w-5"/><div><p className="text-xs text-slate-400 xl:text-[11px]">{label}</p><p className="mt-1 text-sm font-semibold xl:mt-0 xl:text-xs">{value}</p></div></Link>}

function MetricCard({icon:Icon,label,value,helper,progress,tone='blue',href,dots}:any){
  const {t} = useI18n();
  const body = (
    <article className={`${panel} h-full p-4 transition hover:border-blue-500/50 xl:px-3 xl:py-2.5`}>
      <p className="flex items-center gap-2 text-xs text-slate-300 xl:text-[11px]"><Icon className={`h-4 w-4 ${tone==='green'?'text-green-400':'text-blue-400'}`}/><span className="truncate">{label}</span></p>
      <p className="mt-4 text-2xl font-black xl:mt-1 xl:text-xl xl:leading-tight">{value}</p>
      <div className="mt-2 flex justify-between text-xs text-slate-400 xl:mt-0.5 xl:text-[11px]"><span className="truncate">{helper}</span>{href?<span className="text-blue-400">{t('web.dashboard.viewAll')}</span>:null}</div>
      {typeof progress==='number'?<div className="mt-3 h-1.5 overflow-hidden rounded bg-[#18344e] xl:mt-1.5 xl:h-1"><div className={tone==='green'?'h-full bg-green-400':'h-full bg-blue-500'} style={{width:`${Math.min(100,Math.max(0,progress))}%`}}/></div>:null}
      {dots?<div className="mt-3 flex gap-2 xl:mt-1.5 xl:gap-1.5">{[1,2,3,4,5].map(dot=><span key={dot} className={`h-2 w-2 rounded-full xl:h-1.5 xl:w-1.5 ${dot<=dots?'bg-green-400':'bg-[#294866]'}`}/>)}</div>:null}
    </article>
  );
  return href?<Link href={href}>{body}</Link>:body;
}

const ONLINE_STATES = ['ONLINE','SYNCING','LOCKED'];
const ROW_GRID = 'grid grid-cols-[1.3fr_.55fr_.65fr_.7fr_auto]';

function DevicesPanel({devices,onChanged}:{devices:ApiDevice[];onChanged?:()=>void}){
  const {t} = useI18n();
  return (
    <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
      <PanelTitle title={t('web.advanced.yourDevices')} href="/devices"/>
      <div className="px-4 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:px-3">
        <div className={`${ROW_GRID} border-b border-[#1d3a5b] py-2 text-[11px] text-slate-400 xl:py-1`}><span>{t('web.dashboard.device')}</span><span>{t('web.advanced.status')}</span><span>{t('web.advanced.lastSeen')}</span><span>{t('web.dashboard.protection')}</span><span/></div>
        <div className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
          {devices.length ? devices.slice(0,8).map(device=>{
            const online=ONLINE_STATES.includes(String(device.status||'').toUpperCase());
            return (
              <div key={device.id} className={`${ROW_GRID} items-center border-b border-[#132d48] py-3 text-xs last:border-0 xl:py-1.5`}>
                <Link href={`/devices?device=${encodeURIComponent(device.id)}`} className="flex min-w-0 items-center gap-3 xl:gap-2"><span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-[#18344e] xl:h-7 xl:w-7"><DeviceImage deviceId={device.id} category={deviceCategory(device.type, (device as {osFamily?: string}).osFamily)} className="h-7 w-7 object-contain xl:h-6 xl:w-6"/></span><span className="min-w-0"><b className="block truncate">{device.name}</b><small className="block truncate text-slate-500">{device.model||device.osFamily||device.os_family||device.type}</small></span></Link>
                <span className={online?'text-green-400':'text-slate-400'}>● {online?t('web.dashboard.online'):t('web.dashboard.offline')}</span>
                <span className="text-slate-400">{relativeTime(device.lastSyncAt||device.updatedAt)}</span>
                <DashboardDeviceActions device={{id: device.id, name: device.name}} online={online} onChanged={onChanged}/>
                <Link href={`/devices?device=${encodeURIComponent(device.id)}`} aria-label={`Open details for ${device.name}`} title="Device details" className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-white/10"><ChevronRight className="h-4 w-4"/></Link>
              </div>
            );
          }) : <p className="p-8 text-center text-sm text-slate-400 xl:p-4">{t('web.dashboard.noDevicesRegisteredUseAdd')}</p>}
        </div>
      </div>
      <div className="flex gap-4 border-t border-[#1d3a5b] px-4 py-3 text-[11px] xl:shrink-0 xl:py-1.5"><span className="text-green-400">{t('web.dashboard.online2')} {devices.filter(d=>String(d.status).toUpperCase()==='ONLINE').length}</span><span className="text-slate-400">{t('web.dashboard.offline2')} {devices.filter(d=>String(d.status).toUpperCase()!=='ONLINE').length}</span></div>
    </section>
  );
}

function LocationsPanel({locations,mapDevices,deviceNames}:{locations:LocationRow[];mapDevices:any[];deviceNames:Map<string,string>}){
  const {t} = useI18n();
  return (
    <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
      <PanelTitle title={t('web.advanced.lastKnownLocations')} href="/devices"/>
      <div className="h-[165px] overflow-hidden xl:h-auto xl:min-h-[110px] xl:flex-1"><DeviceMap devices={mapDevices} heightClassName="h-full"/></div>
      <div className="space-y-2 p-4 xl:max-h-[40%] xl:shrink-0 xl:space-y-1.5 xl:overflow-y-auto xl:px-3 xl:py-2">
        {locations.slice(0,4).map((location,index)=>(
          <div key={`${location.deviceId}-${index}`} className="flex items-center gap-3 text-xs xl:gap-2">
            <MapPin className={`h-4 w-4 shrink-0 ${['text-green-400','text-blue-400','text-amber-400','text-violet-400'][index%4]}`}/>
            <p className="min-w-0 flex-1"><b className="block truncate">{location.address||location.city||t('web.dashboard.locationReported')}</b><small className="block truncate text-slate-500">{deviceNames.get(location.deviceId)||location.deviceId} · {relativeTime(location.recordedAt)}</small></p>
            <span className="text-slate-400">{index===0?t('web.dashboard.current'):t('web.dashboard.recent')}</span>
          </div>
        ))}
        {!locations.length?<p className="text-center text-xs text-slate-400">{t('web.dashboard.noDeviceLocationsHaveBeen')}</p>:null}
      </div>
    </section>
  );
}

function ActivityPanel({items}:{items:ActivityRow[]}){
  const {t} = useI18n();
  return (
    <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
      <PanelTitle title={t('web.activity.recentActivity')} href="/activity"/>
      <div className="p-4 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:px-3 xl:py-2">
        {items.length ? items.slice(0,8).map((item,index)=>(
          <Link href="/activity" key={item.id} className="flex gap-3 border-b border-[#18344e] py-3 first:pt-0 last:border-0 xl:gap-2 xl:py-1.5">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full xl:h-7 xl:w-7 ${index%3===0?'bg-green-500/15 text-green-400':index%3===1?'bg-blue-500/15 text-blue-400':'bg-violet-500/15 text-violet-400'}`}><Activity className="h-4 w-4"/></span>
            <span className="min-w-0 flex-1"><b className="block truncate text-xs">{item.title}</b><small className="block truncate text-slate-500">{item.description}</small></span>
            <time className="text-[10px] text-slate-500">{relativeTime(item.createdAt)}</time>
          </Link>
        )) : <p className="p-8 text-center text-sm text-slate-400 xl:p-4">{t('web.dashboard.noRecentAccountActivity')}</p>}
      </div>
    </section>
  );
}

function StoragePanel({percent,used,total,plan}:any){
  const {t} = useI18n();
  // One colour language: used = blue, free = the track. The ring, the meter and the legend all use it.
  const known = Number(total) > 0;
  const free = Math.max(0, total - used);
  const shown = !known ? '—' : used > 0 && percent < 1 ? '<1%' : `${percent}%`;
  const R = 30, C = 2 * Math.PI * R;
  const planName = plan ? String(plan).charAt(0).toUpperCase() + String(plan).slice(1) : '';
  return (
    <section className={`${panel} p-4 xl:px-3 xl:py-2.5`}>
      <PanelTitleInline title={t('web.backup.storageOverview')} href="/billing" label={t('web.advanced.manageStorage')}/>
      <div className="mt-3 grid grid-cols-[auto_1fr] items-center gap-3 xl:mt-1.5 xl:gap-2.5">
        <div className="relative h-[98px] w-[98px] shrink-0 xl:h-[86px] xl:w-[86px]" role="img" aria-label={known ? `${shown} of storage used` : 'Storage unavailable'}>
          <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90">
            <circle cx="36" cy="36" r={R} fill="none" stroke="#18344e" strokeWidth="8"/>
            {known && used > 0 ? <circle cx="36" cy="36" r={R} fill="none" stroke="#3b82f6" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${Math.max(2, C * Math.min(1, used / total))} ${C}`}/> : null}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center leading-none"><div><p className="text-[19px] font-extrabold xl:text-[17px]">{shown}</p><p className="mt-0.5 text-[9.5px] font-medium uppercase tracking-wide text-slate-400">{t('web.backup.used')}</p></div></div>
        </div>
        <div className="min-w-0">
          {known ? (
            <>
              <p className="flex flex-wrap items-baseline gap-x-1.5 leading-tight"><b className="text-[18px] font-extrabold xl:text-[16px]">{formatBytes(used)}</b><span className="text-[11px] text-slate-400">/ {formatBytes(total)}</span></p>
              {planName ? <p className="mt-0.5 text-[10.5px] font-medium text-slate-400">{planName} plan · whole account</p> : null}
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#18344e]" role="presentation"><div className="h-full rounded-full bg-blue-500" style={{width:`${Math.min(100,Math.max(used>0?2:0,percent))}%`}}/></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] leading-none">
                <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-blue-500"/><span className="text-slate-400">{t('web.backup.used')}</span><b>{formatBytes(used)}</b></span>
                <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#2c4d6e]"/><span className="text-slate-400">{t('web.advanced.available')}</span><b>{formatBytes(free)}</b></span>
              </div>
            </>
          ) : <p className="text-[12px] font-semibold text-slate-400">Storage allowance unavailable</p>}
        </div>
      </div>
    </section>
  );
}

function BackupSummary({backups,readiness}:{backups:DeviceBackup[];readiness:BackupReadiness|null}){
  const {t} = useI18n();
  const total=backups.reduce((sum,item)=>sum+Number(item.sizeBytes||0),0);
  return (
    <section className={`${panel} p-4 xl:px-3 xl:py-2.5`}>
      <PanelTitleInline title={t('web.dashboard.backupSummary')} href="/backup" label={t('web.dashboard.viewBackups')}/>
      <div className="mt-4 space-y-3 text-xs xl:mt-2 xl:space-y-1.5 xl:text-[11px]"><SummaryLine icon={Database} label={t('web.dashboard.totalSnapshots')} value={String(backups.length)}/><SummaryLine icon={ShieldCheck} label={t('web.dashboard.latestSnapshot')} value={relativeTime(readiness?.lastSuccessfulBackup)}/><SummaryLine icon={HardDrive} label={t('web.dashboard.totalSize')} value={formatBytes(total)}/><SummaryLine icon={RefreshCw} label={t('web.dashboard.nextBackup')} value={readiness?.nextScheduledBackup?new Date(readiness.nextScheduledBackup).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Not scheduled'}/></div>
    </section>
  );
}

function QuickActions(){
  const {t} = useI18n();
  const actions=[['Create Backup','/backup?action=create',CloudUpload],['Transfer Data','/backup?action=transfer',RefreshCw],['Restore Backup','/backup?action=restore',ArchiveRestore],['View Devices','/devices',Smartphone]] as const;
  return (
    <section className={`${panel} p-4 xl:px-3 xl:py-2.5`}>
      <h2 className="font-bold xl:text-sm">{t('web.dashboard.quickActions')}</h2>
      <div className="mt-4 grid grid-cols-2 gap-2 xl:mt-2 xl:gap-1.5">{actions.map(([label,href,Icon])=><Link key={label} href={href} className="flex items-center gap-2 rounded-lg border border-[#294866] bg-[#0a2039] p-3 text-xs font-semibold hover:border-blue-500 xl:p-2 xl:text-[11px]"><Icon className="h-4 w-4 shrink-0 text-blue-400"/><span className="leading-tight">{label}</span></Link>)}</div>
    </section>
  );
}

function ProtectionFeatures({score,backupReady}:{score:number;backupReady:boolean}){
  const {t} = useI18n();
  const rows=[['Real-time Protection',score>0,Shield],[t('web.dashboard.remoteLockWipe'),true,Lock],['Backup Encryption',backupReady,CloudUpload],['Two-Factor Authentication',score>=60,ShieldCheck]] as const;
  return (
    <section className={`${panel} p-4 xl:px-3 xl:py-2.5`}>
      <h2 className="font-bold xl:text-sm">{t('web.dashboard.protectionFeatures')}</h2>
      <div className="mt-3 space-y-2 xl:mt-1.5 xl:space-y-1">{rows.map(([label,enabled,Icon])=><Link href={label.includes('Backup')?'/backup':'/protection'} key={label} className="flex items-center gap-3 text-xs xl:gap-2 xl:text-[11px]"><Icon className="h-4 w-4 shrink-0 text-slate-300"/><span className="flex-1 truncate">{label}</span><Badge className={enabled?'bg-green-500/20 text-green-300':'bg-amber-500/20 text-amber-300'}>{enabled?t('web.backendControls.enabled'):t('web.backup.needsSetup')} ›</Badge></Link>)}</div>
    </section>
  );
}

function PanelTitle({title,href}:{title:string;href:string}){
  const {t} = useI18n();
  return <div className="flex items-center justify-between border-b border-[#1d3a5b] px-4 py-3 xl:shrink-0 xl:px-3 xl:py-2"><h2 className="font-bold xl:text-sm">{title}</h2><Link href={href} className="rounded border border-blue-500/60 px-3 py-1 text-xs text-blue-400 xl:px-2 xl:py-0.5 xl:text-[11px]">{t('web.activity.viewAll')}</Link></div>;
}
function PanelTitleInline({title,href,label}:{title:string;href:string;label:string}){return <div className="flex items-center justify-between"><h2 className="font-bold xl:text-sm">{title}</h2><Link href={href} className="rounded border border-blue-500/60 px-3 py-1 text-[10px] text-blue-400 xl:px-2 xl:py-0.5">{label}</Link></div>}
function Legend({color,label,value}:any){return <p className="flex items-center"><span className={`mr-2 h-2 w-2 rounded-full ${color}`}/><span className="text-slate-400">{label}</span><b className="ml-auto">{value}</b></p>}
function SummaryLine({icon:Icon,label,value}:any){return <p className="flex items-center gap-3 xl:gap-2"><Icon className="h-4 w-4 text-slate-400"/><span className="text-slate-400">{label}</span><b className="ml-auto max-w-40 truncate">{value}</b></p>}

'use client';

import {
  CalendarDays,
  CheckCircle2,
  CloudUpload,
  Eye,
  MoreHorizontal,
  Pause,
  RotateCcw,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import type {
  BackupEligibleDevice,
  BackupPolicySummary,
  BackupType,
  DeviceBackup,
} from '@/features/backups/services/backup.api';
import {useI18n} from '@/components/i18n-provider';
import {SnapshotMenu} from './snapshot-actions';
import {ScheduleManager} from './schedule-manager';

const panel =
  'rounded-2xl border border-[#1d3a5b] bg-[#071a31]/90 shadow-[0_18px_50px_rgba(0,0,0,.18)]';

function formatBytes(value: number) {
  const gb = Number(value || 0) / 1024 / 1024 / 1024;
  return gb < 1 ? `${(gb * 1024).toFixed(1)} MB` : `${gb.toFixed(2)} GB`;
}

function SectionTitle({
  children,
  onViewAll,
}: {
  children: React.ReactNode;
  onViewAll: () => void;
}) {
  const {t} = useI18n();
  return (
    <div className="flex items-center justify-between border-b border-[#1d3a5b] px-4 py-3 xl:shrink-0 xl:px-3 xl:py-2">
      <h2 className="font-bold xl:text-sm">{children}</h2>
      <button onClick={onViewAll} className="text-xs text-blue-400 hover:text-blue-300">
        {t('web.activity.viewAll')}
      </button>
    </div>
  );
}

function BackupBadge({type}: {type: BackupType}) {
  const color =
    type === 'EVIDENCE'
      ? 'bg-violet-500/20 text-violet-300'
      : type === 'FULL'
        ? 'bg-slate-500/20 text-slate-200'
        : 'bg-blue-500/20 text-blue-300';
  return <Badge className={color}>{type}</Badge>;
}

function StatusBadge({status}: {status: string}) {
  const color =
    status === 'COMPLETED'
      ? 'bg-green-500/20 text-green-300'
      : status === 'FAILED'
        ? 'bg-red-500/20 text-red-300'
        : 'bg-blue-500/20 text-blue-300';
  return <Badge className={color}>{status}</Badge>;
}

export function BackendNextSchedule({
  value,
  description,
  onOpen,
}: {
  value?: string | null;
  description?: string | null;
  onOpen: () => void;
}) {
  const {t} = useI18n();
  const date = value ? new Date(value) : null;
  return (
    <div className="p-3 xl:px-3 xl:py-1">
      <p className="text-sm font-semibold text-blue-200 xl:text-xs">{t('web.backendControls.nextScheduledBackup')}</p>
      <div className="mt-4 flex gap-3 xl:mt-1.5 xl:gap-2">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[#18344e] xl:h-8 xl:w-8">
          <CalendarDays className="h-6 w-6 xl:h-4 xl:w-4" />
        </div>
        <div>
          <p className="font-bold text-blue-400">
            {date && !Number.isNaN(date.getTime())
              ? date.toLocaleString([], {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})
              : t('web.backendControls.notScheduled')}
          </p>
          <p className="mt-1 text-xs text-slate-400 xl:mt-0 xl:text-[11px]">{description || t('web.backendControls.configuredPerDevicePolicy')}</p>
        </div>
      </div>
      <button onClick={onOpen} className="mt-4 text-xs font-semibold text-blue-400 hover:text-blue-300 xl:mt-1.5 xl:text-[11px]">
        {date ? t('web.backendControls.viewScheduled') : 'Set up a schedule'}
      </button>
    </div>
  );
}

export function BackendSnapshotsPanel({
  backups,
  loading,
  onViewAll,
  onDetails,
  onRestore,
  onTest,
  onRemove,
}: {
  backups: DeviceBackup[];
  loading: boolean;
  onViewAll: () => void;
  onDetails: (backup: DeviceBackup) => void;
  onRestore: (backup: DeviceBackup) => void;
  onTest: (backup: DeviceBackup) => void;
  onRemove: (backup: DeviceBackup) => void;
}) {
  const {t} = useI18n();
  return (
    <div className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1 xl:rounded-xl`}>
      <SectionTitle onViewAll={onViewAll}>{t('web.backendControls.recentBackupSnapshots')}</SectionTitle>
      {loading ? (
        <p className="p-8 text-center text-slate-400 xl:p-4">{t('web.backendControls.loadingSnapshots')}</p>
      ) : backups.length === 0 ? (
        <p className="p-8 text-center text-slate-400 xl:p-4">
          {t('web.backendControls.noBackupSnapshotsYetRegister')}
        </p>
      ) : (
        <SnapshotTable
          backups={backups.slice(0, 5)}
          onDetails={onDetails}
          onRestore={onRestore}
          onTest={onTest}
          onRemove={onRemove}
        />
      )}
    </div>
  );
}

function SnapshotTable({
  backups,
  onDetails,
  onRestore,
  onTest,
  onRemove,
}: {
  backups: DeviceBackup[];
  onDetails: (backup: DeviceBackup) => void;
  onRestore: (backup: DeviceBackup) => void;
  onTest: (backup: DeviceBackup) => void;
  onRemove: (backup: DeviceBackup) => void;
}) {
  const {t} = useI18n();
  return (
    <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
      <table className="w-full min-w-[800px] text-left text-xs xl:min-w-0">
        <thead className="sticky top-0 z-10 bg-[#091c33] text-slate-300">
          <tr>
            <th className="p-3 xl:px-2 xl:py-1.5">{t('web.backendControls.snapshotName')}</th><th className="p-3 xl:px-2 xl:py-1.5">{t('web.backendControls.sourceDevice')}</th>
            <th className="p-3 xl:px-2 xl:py-1.5">{t('web.advanced.type')}</th><th className="p-3 xl:px-2 xl:py-1.5">{t('web.advanced.status')}</th>
            <th className="p-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{t('web.backendControls.files')}</th><th className="p-3 xl:px-2 xl:py-1.5">{t('web.backendControls.size')}</th>
            <th className="p-3 xl:px-2 xl:py-1.5">{t('web.advanced.created')}</th><th className="p-3 xl:px-2 xl:py-1.5">{t('web.advanced.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {backups.map(backup => (
            <tr key={backup.id} className="border-t border-[#18344e]">
              <td className="p-3 xl:px-2 xl:py-1.5">
                <p className="max-w-40 truncate font-semibold">{String(backup.metadata?.label || `${backup.backupType} Backup`)}</p>
                <p className="mt-1 max-w-36 truncate text-slate-500 xl:mt-0 xl:max-w-28">{t('web.backendControls.snapshotId')} {backup.id}</p>
              </td>
              <td className="p-3 xl:px-2 xl:py-1.5">
                <p>{backup.device?.name || t('web.backendControls.registeredDevice')}</p>
                <p className="mt-1 max-w-28 truncate text-slate-500 xl:mt-0">{backup.deviceId}</p>
              </td>
              <td className="p-3 xl:px-2 xl:py-1.5"><BackupBadge type={backup.backupType} /></td>
              <td className="p-3 xl:px-2 xl:py-1.5"><StatusBadge status={backup.status} /></td>
              <td className="p-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{Number(backup.metadata?.fileCount || 0).toLocaleString()}</td>
              <td className="p-3 xl:px-2 xl:py-1.5">{formatBytes(backup.sizeBytes)}</td>
              <td className="p-3 xl:px-2 xl:py-1.5">{new Date(backup.createdAt).toLocaleDateString()}</td>
              <td className="p-3 xl:px-2 xl:py-1.5">
                <div className="flex gap-1">
                  <button aria-label={t('web.backendControls.viewSnapshot')} className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e] xl:h-6 xl:w-6" onClick={() => onDetails(backup)}><Eye className="h-3.5 w-3.5" /></button>
                  <button aria-label={t('web.backendControls.restoreSnapshot')} className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e] xl:h-6 xl:w-6" onClick={() => onRestore(backup)}><RotateCcw className="h-3.5 w-3.5" /></button>
                  <SnapshotMenu backup={backup} onDetails={onDetails} onRestore={onRestore} onTest={onTest} onRemove={onRemove} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BackendEligibleDevices({
  devices,
  onViewAll,
}: {
  devices: BackupEligibleDevice[];
  onViewAll: () => void;
}) {
  const {t} = useI18n();
  return (
    <div className={`${panel} overflow-hidden xl:shrink-0 xl:rounded-xl`}>
      <SectionTitle onViewAll={onViewAll}>{t('web.backendControls.eligibleDevicesForTransfer')}</SectionTitle>
      <DeviceGrid devices={devices.slice(0, 4)} />
      <p className="border-t border-[#1d3a5b] px-4 py-3 text-[11px] text-slate-400 xl:truncate xl:px-3 xl:py-1">
        {t('web.backendControls.missingStolenSuspendedOrUnverified')}
      </p>
    </div>
  );
}

function DeviceGrid({devices}: {devices: BackupEligibleDevice[]}) {
  const {t} = useI18n();
  if (!devices.length) return <p className="p-6 text-sm text-slate-400 xl:p-3">{t('web.backendControls.noRegisteredDevicesAreAvailable')}</p>;
  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 xl:gap-2 xl:p-2">
      {devices.map(device => (
        <div key={device.id} className="rounded-xl border border-[#294866] bg-[#091c33] p-3 xl:p-2">
          <div className="flex items-start gap-3 xl:gap-2">
            <span className="grid h-14 w-10 shrink-0 place-items-center rounded-lg bg-[#18344e] xl:h-9 xl:w-8"><Smartphone className="h-7 w-7 text-blue-300 xl:h-5 xl:w-5" /></span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold">{device.name}</p>
              <Badge className={device.eligible ? 'mt-1 bg-green-500/20 text-green-300' : 'mt-1 bg-red-500/20 text-red-300'}>{device.eligible ? t('web.advanced.eligible') : t('web.backendControls.notEligible')}</Badge>
              <p className="mt-1 truncate text-[10px] text-slate-500">{device.id}</p>
            </div>
          </div>
          <p className={`mt-3 flex items-center gap-2 text-xs xl:mt-1 xl:text-[11px] ${device.eligible ? 'text-green-400' : 'text-amber-300'}`}>
            {device.eligible ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {device.eligible ? `Available: ${formatBytes(device.availableBytes)}` : `Reason: ${device.exclusions[0] || 'Policy restriction'}`}
          </p>
        </div>
      ))}
    </div>
  );
}

export function BackendLiveJobs({jobs,onViewAll}:{jobs:any[];onViewAll:()=>void}) {
  const {t} = useI18n();
  return <div className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1 xl:rounded-xl`}><SectionTitle onViewAll={onViewAll}>{t('web.backendControls.liveBackupJobs')}</SectionTitle><JobList jobs={jobs.slice(0,4)} /></div>;
}

function JobList({jobs}:{jobs:any[]}) {
  const {t} = useI18n();
  if (!jobs.length) return <p className="p-7 text-sm text-slate-400 xl:p-3">{t('web.backendControls.noActiveBackupJobs')}</p>;
  return <div className="space-y-1 p-3 xl:min-h-0 xl:flex-1 xl:space-y-0 xl:overflow-y-auto xl:p-2">{jobs.map(job=><div key={job.id} className="flex items-center gap-3 border-b border-[#18344e] py-3 last:border-0 xl:gap-2 xl:py-1.5"><span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500/15 text-blue-300"><CloudUpload className="h-4 w-4"/></span><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{job.backupType} {t('web.backendControls.backup')}</p><div className="mt-1 flex items-center gap-2"><progress className="h-1.5 flex-1 [&::-webkit-progress-bar]:bg-[#18344e] [&::-webkit-progress-value]:bg-blue-500" max={100} value={Number(job.progress||0)}/><span className="text-[10px]">{job.progress||0}%</span></div><p className="mt-1 text-[10px] text-slate-500">{job.status} · {job.id}</p></div><span className="grid h-8 w-8 place-items-center rounded-lg border border-[#294866]"><Pause className="h-3.5 w-3.5"/></span></div>)}</div>;
}

export function AllRecordsModal({view,backups,jobs,devices,policies,close,restore,details,test,remove,onPoliciesChanged}:any) {
  const {t} = useI18n();
  const title = view === 'snapshots' ? t('web.backendControls.allBackupSnapshots') : view === 'jobs' ? t('web.backendControls.allBackupJobs') : view === 'devices' ? t('web.backendControls.allTransferDevices') : t('web.backendControls.scheduledBackupPolicies');
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/75 p-3"><div className="flex max-h-[calc(100vh-1.5rem)] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#294866] bg-[#071a31]"><div className="flex shrink-0 items-center justify-between border-b border-[#1d3a5b] px-4 py-2.5"><div><p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{t('web.backendControls.liveBackendRecords')}</p><h2 className="text-lg font-black">{title}</h2></div><Button variant="outline" className="border-[#294866]" onClick={close}><X className="h-4 w-4" /></Button></div><div className="min-h-0 flex-1 overflow-y-auto">{view==='snapshots'?backups.length?<SnapshotTable backups={backups} onDetails={details} onRestore={restore} onTest={test} onRemove={remove}/>:<Empty text={t('web.backendControls.noSnapshotsWereReturnedBy')}/>:null}{view==='jobs'?<JobList jobs={jobs}/>:null}{view==='devices'?<DeviceGrid devices={devices}/>:null}{view==='schedule'?<ScheduleManager devices={devices} policies={policies} onChanged={onPoliciesChanged}/>:null}</div></div></div>;
}

function PolicyList({policies}:{policies:BackupPolicySummary[]}) {
  const {t} = useI18n();
  if (!policies.length) return <Empty text={t('web.backendControls.noScheduledBackupPoliciesExist')} />;
  return <div className="grid gap-2 p-3 md:grid-cols-2">{policies.map(policy=><div key={policy.id||policy.deviceId} className="rounded-xl border border-[#294866] bg-[#091c33] p-4"><div className="flex items-start justify-between"><div><p className="font-semibold">{policy.deviceName}</p><p className="mt-1 text-xs text-slate-500">{policy.deviceModel||policy.deviceType} · {policy.deviceId}</p></div><Badge className={policy.enabled?'bg-green-500/20 text-green-300':'bg-amber-500/20 text-amber-300'}>{policy.enabled?t('web.backendControls.enabled'):t('web.backendControls.paused')}</Badge></div><div className="mt-4 grid grid-cols-2 gap-3 text-xs"><p className="text-slate-400">{t('web.backendControls.schedule')}<br/><span className="text-white">{policy.schedule}</span></p><p className="text-slate-400">{t('web.advanced.retention')}<br/><span className="text-white">{policy.retentionDays} days</span></p><p className="text-slate-400">{t('web.backendControls.network')}<br/><span className="text-white">{policy.wifiOnly?t('web.advanced.wiFiOnly'):t('web.advanced.anyNetwork')}</span></p><p className="text-slate-400">{t('web.backendControls.power')}<br/><span className="text-white">{policy.chargingOnly?t('web.advanced.chargingOnly'):`Minimum ${policy.minimumBatteryPercent}%`}</span></p></div></div>)}</div>;
}

function Empty({text}:{text:string}){return <p className="p-10 text-center text-sm text-slate-400">{text}</p>}

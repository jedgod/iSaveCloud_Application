'use client';

import {useEffect, useMemo, useState, type ReactNode} from 'react';
import Link from 'next/link';
import {toast} from 'sonner';
import {
  AlertTriangle,
  ArchiveRestore,
  CalendarDays,
  Check,
  CheckCircle2,
  CloudUpload,
  Eye,
  FileCheck2,
  HardDrive,
  MoreHorizontal,
  Pause,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {useBackups} from '@/features/backups/hooks/useBackups';
import {
  backupApi,
  type BackupEligibleDevice,
  type BackupPolicySummary,
  type BackupType,
  type DeviceBackup,
} from '@/features/backups/services/backup.api';
import {getEntitlements} from '@/lib/entitlements';
import {normalizePlan, type Plan} from '@/lib/feature-gating';
import {
  AllRecordsModal,
  BackendEligibleDevices,
  BackendLiveJobs,
  BackendNextSchedule,
  BackendSnapshotsPanel,
} from './backend-controls';
import {RemoveSnapshotDialog, SnapshotDetailsDialog, statusExplanation} from './snapshot-actions';
import {useI18n} from '@/components/i18n-provider';

const panel = 'rounded-2xl border border-[#1d3a5b] bg-[#071a31]/90 shadow-[0_18px_50px_rgba(0,0,0,.18)]';
const input = 'h-9 w-full rounded-lg border border-[#294866] bg-[#061427] px-3 text-sm text-white outline-none focus:border-blue-500';

export default function BackupDashboardPage() {
  const {t} = useI18n();
  const {
    backups,
    usage,
    readiness,
    eligibleDevices,
    jobs,
    loading,
    error,
    refresh,
    createBackup,
    restoreBackup,
  } = useBackups();
  const [plan, setPlan] = useState<Plan>('free');
  const [createMode, setCreateMode] = useState<BackupType | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  // Deep links from the dashboard Quick Actions (?action=create|transfer|restore). They are remembered, the address is cleaned, and once the backup data has loaded the matching
  // dialog opens. Nothing is started automatically: the person still confirms inside the dialog.
  const [deepLink, setDeepLink] = useState<string | null>(null);
  useEffect(() => {
    const action = new URLSearchParams(window.location.search).get('action');
    if (action === 'create' || action === 'transfer' || action === 'restore') {
      setDeepLink(action);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [detailsFor, setDetailsFor] = useState<DeviceBackup | null>(null);
  const [removeFor, setRemoveFor] = useState<DeviceBackup | null>(null);
  const [transfer, setTransfer] = useState<{backup: DeviceBackup; mode: 'transfer' | 'restore'} | null>(null);
  const [notice, setNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [allView, setAllView] = useState<
    'snapshots' | 'jobs' | 'devices' | 'schedule' | null
  >(null);
  const [policies, setPolicies] = useState<BackupPolicySummary[]>([]);

  useEffect(() => {
    getEntitlements()
      .then(result => setPlan(normalizePlan(result.plan?.id)))
      .catch(() => setPlan('free'));
  }, []);

  const completed = useMemo(
    () => backups.filter(backup => backup.status === 'COMPLETED'),
    [backups],
  );
  const latestCompleted = completed[0];
  const storagePercent = usage?.totalBytes
    ? Math.min(100, Math.round((usage.usedBytes / usage.totalBytes) * 100))
    : 0;
  const eligibleCount = eligibleDevices.filter(device => device.eligible).length;
  const hasCapacity = Boolean(
    usage && usage.entitlementStatus === 'ACTIVE' && usage.availableBytes > 0 && !usage.overQuota,
  );

  // Why a backup cannot be created right now, in the server's own terms (a device must be verified, the subscription active, space left). Empty = it can.
  function createBlockers(): {reasons: string[]; links: Array<{label: string; href: string}>} {
    const reasons: string[] = [];
    const links: Array<{label: string; href: string}> = [];
    if (!usage || usage.entitlementStatus !== 'ACTIVE') {
      reasons.push('An active paid backup subscription is required.');
      links.push({label: 'Manage plan', href: '/billing'});
    } else if (usage.overQuota || usage.availableBytes <= 0) {
      reasons.push('There is no backup storage left on your plan.');
      links.push({label: 'Upgrade storage', href: '/billing'});
    }
    if (eligibleCount === 0) {
      if (!eligibleDevices.length) {
        reasons.push('No device is registered yet.');
        links.push({label: 'Register a device', href: '/register-device'});
      } else {
        for (const device of eligibleDevices) reasons.push(`${device.name}: ${device.exclusions.join('; ') || 'not eligible for backup'}.`);
        links.push({label: 'Open My Devices', href: '/devices'});
      }
    }
    return {reasons, links};
  }

  function openCreate(type: BackupType) {
    if (loading) return void toast.info('Still loading your backup details. Try again in a moment.');
    const {reasons, links} = createBlockers();
    if (!reasons.length) return setCreateMode(type);
    setBlocked({
      title: type === 'EVIDENCE' ? 'Evidence Vault is not available yet' : 'A backup cannot be created yet',
      intro: 'A backup can only be created from a verified device, on an active plan with storage left. Here is what is missing:',
      reasons,
      links,
    });
  }

  function noBackupDialog(what: string) {
    const {reasons, links} = createBlockers();
    setBlocked({
      title: `No backup to ${what} yet`,
      intro: `Only a completed backup can be ${what === 'test' ? 'tested' : what === 'restore' ? 'restored' : 'transferred'}. This account has none yet.`,
      reasons: reasons.length ? ['Create one first. It cannot be created right now:', ...reasons] : ['Create a backup first, then come back here.'],
      links,
      action: reasons.length ? undefined : {label: 'Create a backup', run: () => { setBlocked(null); openCreate('INCREMENTAL'); }},
    });
  }

  // A snapshot that is still queued, running or failed cannot be restored, transferred or tested. Say what it is waiting for.
  function notReadyDialog(backup: DeviceBackup, what: string) {
    const explain = statusExplanation(backup);
    setBlocked({
      title: `This backup cannot be ${what} yet`,
      intro: `Only a completed backup can be ${what}. This one is ${String(backup.status).toLowerCase()}.`,
      reasons: [`${explain.title}: ${explain.body}`],
      links: [],
      action: {label: 'View details', run: () => { setBlocked(null); setDetailsFor(backup); }},
    });
  }

  async function removeSnapshot(backup: DeviceBackup) {
    await backupApi.delete(backup.id);
    setRemoveFor(null);
    setDetailsFor(null);
    toast.success(backup.status === 'COMPLETED' ? 'Snapshot deleted.' : 'Backup cancelled and removed.');
    await refresh();
  }

  function startTransfer(backup: DeviceBackup | undefined, mode: 'transfer' | 'restore') {
    if (loading) return void toast.info('Still loading your backup details. Try again in a moment.');
    if (!backup) return noBackupDialog(mode);
    if (backup.status !== 'COMPLETED') return notReadyDialog(backup, mode === 'restore' ? 'restored' : 'transferred');
    setTransfer({backup, mode});
  }

  async function testRestore(backup?: DeviceBackup) {
    if (loading) return void toast.info('Still loading your backup details. Try again in a moment.');
    if (!backup) return noBackupDialog('test');
    if (backup.status !== 'COMPLETED') return notReadyDialog(backup, 'tested');
    const toastId = toast.loading('Checking restore readiness…');
    try {
      const result = await backupApi.testRestore(backup.id);
      const message = result.passed ? t('web.backup.restoreReadinessPassedManifestEncryption') : t('web.backup.restoreReadinessDidNotPass');
      setNotice(message);
      result.passed ? toast.success(message, {id: toastId}) : toast.error(message, {id: toastId});
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t('web.backup.restoreReadinessTestFailed');
      setNotice(message);
      toast.error(message, {id: toastId});
    }
  }

  // Act on a dashboard shortcut once the data is in.
  useEffect(() => {
    if (!deepLink || loading) return;
    const action = deepLink;
    setDeepLink(null);
    if (action === 'create') return openCreate('INCREMENTAL');
    setHighlight(action);
    document.getElementById(`backup-action-${action}`)?.scrollIntoView({block: 'center', behavior: 'smooth'});
    window.setTimeout(() => setHighlight(null), 4000);
    startTransfer(latestCompleted, action as 'transfer' | 'restore');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLink, loading]);

  async function refreshDashboard() {
    setRefreshing(true);
    setNotice('');
    try {
      await refresh();
      setNotice(`Backup Center refreshed at ${new Date().toLocaleTimeString()}.`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : 'Refresh failed.');
    } finally {
      setRefreshing(false);
    }
  }

  async function openSchedule() {
    try {
      const result = await backupApi.policies();
      setPolicies(result.policies);
      setAllView('schedule');
    } catch (cause) {
      setNotice(
        cause instanceof Error
          ? cause.message
          : t('web.backup.unableToLoadScheduledBackup'),
      );
    }
  }

  return (
    <AppShell
      backgroundClassName="bg-[#031225] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-4 p-5 md:p-6 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-wrap items-center justify-between gap-4 px-3 xl:shrink-0 xl:gap-3 xl:px-0">
        <div>
          <h1 className="text-3xl font-black tracking-tight xl:text-xl">{t('web.backup.backupCenter')}</h1>
          <p className="mt-1 text-sm text-slate-300 xl:mt-0 xl:text-xs">
            {t('web.backup.createEncryptedDeviceBackupsRestore')}
          </p>
        </div>
        <div className="flex gap-3">
          <Button variant="outline" className="border-[#294866] bg-[#071a31] xl:h-8 xl:text-xs" disabled={refreshing} onClick={() => void refreshDashboard()}>
            <RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> {refreshing ? t('web.backup.refreshing') : t('web.advanced.refresh')}
          </Button>
          <Button className="bg-blue-600 text-white hover:bg-blue-500 xl:h-8 xl:text-xs" onClick={() => openCreate('INCREMENTAL')}>
            <CloudUpload className="mr-2 h-4 w-4" /> {t('web.advanced.createBackup')}
          </Button>
        </div>
      </header>

      {error ? <Message tone="error">{error}</Message> : null}
      {notice ? <Message tone="info">{notice}</Message> : null}

      <section className={`${panel} grid gap-0 overflow-hidden p-4 lg:grid-cols-5 xl:shrink-0 xl:rounded-xl xl:p-2`}>
        <ReadinessScore score={readiness?.score ?? 0} eligible={eligibleCount} encryption={Boolean(readiness?.encryptionReady)} lastBackup={readiness?.lastSuccessfulBackup} issues={readiness?.blockingIssues.length ?? 0} />
        <StorageOverview percent={storagePercent} used={usage?.usedBytes ?? 0} available={usage?.availableBytes ?? 0} reserved={usage?.reservedBytes ?? 0} total={usage?.totalBytes ?? 0} />
        <CurrentPlan plan={plan} total={usage?.totalBytes ?? 0} />
        <ProtectionStatus encryption={Boolean(readiness?.encryptionReady)} agent={eligibleCount > 0} automatic={Boolean(readiness?.automaticBackupEnabled)} />
        <BackendNextSchedule value={readiness?.nextScheduledBackup} description={readiness?.nextScheduledDescription} onOpen={() => void openSchedule()} />
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:shrink-0 xl:grid-cols-5 xl:gap-2.5">
        <ActionCard icon={CloudUpload} title={t('web.advanced.createBackup')} text={t('web.backup.startANewBackupFor')} tone="blue" onClick={() => openCreate('INCREMENTAL')} />
        <ActionCard id="backup-action-transfer" active={highlight === 'transfer'} icon={CloudUpload} title={t('web.backup.transferBackup')} text={t('web.backup.transferToAnotherRegisteredDevice')} tone="blue" onClick={() => startTransfer(latestCompleted, 'transfer')} />
        <ActionCard id="backup-action-restore" active={highlight === 'restore'} icon={ArchiveRestore} title={t('web.backup.restoreBackup')} text={t('web.backup.restoreDataToADevice')} tone="blue" onClick={() => startTransfer(latestCompleted, 'restore')} />
        <ActionCard icon={ShieldCheck} title={t('web.backup.evidenceVault')} text={t('web.backup.immutableBackupsForRecoveryCases')} tone="violet" onClick={() => openCreate('EVIDENCE')} />
        <ActionCard icon={CheckCircle2} title={t('web.advanced.testRestore2')} text={t('web.backup.verifyBackupIntegrityAndRestore')} tone="violet" onClick={() => void testRestore(latestCompleted)} />
      </section>

      <section className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.75fr_1fr] xl:gap-2.5">
        <div className="flex min-h-0 flex-col gap-4 xl:gap-2.5">
          <BackendSnapshotsPanel backups={backups} loading={loading} onViewAll={() => setAllView('snapshots')} onDetails={backup => setDetailsFor(backup)} onRestore={backup => startTransfer(backup, 'restore')} onTest={backup => void testRestore(backup)} onRemove={backup => setRemoveFor(backup)} />
          <BackendEligibleDevices devices={eligibleDevices} onViewAll={() => setAllView('devices')} />
        </div>
        <div className="flex min-h-0 flex-col gap-4 xl:gap-2.5">
          <BackendLiveJobs jobs={jobs} onViewAll={() => setAllView('jobs')} />
          <StoragePlan usage={usage} percent={storagePercent} />
          <PolicySummary readiness={readiness} devices={eligibleDevices} />
        </div>
      </section>

      <div className="flex justify-center pb-4 xl:shrink-0 xl:pb-0">
        <Link href="/backup/advanced" className="text-sm font-semibold text-blue-400 hover:text-blue-300 xl:text-xs">
          {t('web.backup.openAdvancedBackupPoliciesSecurity')}
        </Link>
      </div>

      {createMode ? (
        <QuickCreate
          initialType={createMode}
          devices={eligibleDevices}
          availableBytes={usage?.availableBytes ?? 0}
          close={() => setCreateMode(null)}
          submit={async payload => {
            try {
              await createBackup(payload);
              setCreateMode(null);
              setNotice(t('web.backup.encryptedBackupCommandQueuedFor'));
            } catch (cause) {
              setNotice(cause instanceof Error ? cause.message : t('web.backup.backupCreationFailed'));
            }
          }}
        />
      ) : null}
      {blocked ? <BlockedDialog blocked={blocked} close={() => setBlocked(null)} /> : null}
      {detailsFor ? <SnapshotDetailsDialog backup={detailsFor} close={() => setDetailsFor(null)} onRestore={backup => startTransfer(backup, 'restore')} onTest={backup => void testRestore(backup)} onRemove={backup => setRemoveFor(backup)} /> : null}
      {removeFor ? <RemoveSnapshotDialog backup={removeFor} close={() => setRemoveFor(null)} confirm={() => removeSnapshot(removeFor)} /> : null}
      {transfer ? (
        <TransferDialog
          backup={transfer.backup}
          mode={transfer.mode}
          close={() => setTransfer(null)}
          submit={async payload => {
            await restoreBackup(payload);
            setTransfer(null);
            const message = t('web.advanced.verifiedReplacementRestoreCommandQueued');
            setNotice(message);
            toast.success(message);
          }}
        />
      ) : null}
      {allView ? (
        <AllRecordsModal
          view={allView}
          backups={backups}
          jobs={jobs}
          devices={eligibleDevices}
          policies={policies}
          onPoliciesChanged={async () => { const result = await backupApi.policies(); setPolicies(result.policies); await refresh(); }}
          close={() => setAllView(null)}
          restore={backup => startTransfer(backup, 'restore')}
          details={(backup: DeviceBackup) => setDetailsFor(backup)}
          test={(backup: DeviceBackup) => void testRestore(backup)}
          remove={(backup: DeviceBackup) => setRemoveFor(backup)}
        />
      ) : null}
    </AppShell>
  );
}

function formatBytes(value: number) {
  const gb = Number(value || 0) / 1024 / 1024 / 1024;
  return gb < 1 ? `${(gb * 1024).toFixed(1)} MB` : `${gb.toFixed(2)} GB`;
}

function Message({tone, children}: {tone: 'error' | 'info'; children: React.ReactNode}) {
  return <div className={`rounded-xl border px-4 py-3 text-sm xl:shrink-0 xl:py-1.5 xl:text-xs ${tone === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-200' : 'border-blue-500/30 bg-blue-500/10 text-blue-100'}`}>{children}</div>;
}

function SectionTitle({children, action}: {children: React.ReactNode; action?: React.ReactNode}) {
  return <div className="flex items-center justify-between border-b border-[#1d3a5b] px-4 py-3 xl:shrink-0 xl:px-3 xl:py-2"><h2 className="font-bold xl:text-sm">{children}</h2>{action}</div>;
}

function ReadinessScore({score, eligible, encryption, lastBackup, issues}: {score: number; eligible: number; encryption: boolean; lastBackup?: string | null; issues: number}) {
  const {t} = useI18n();
  return <div className="border-[#1d3a5b] p-3 lg:border-r xl:px-3 xl:py-1"><p className="text-sm font-semibold text-blue-200 xl:text-xs">{t('web.backup.backupReadinessScore')}</p><div className="mt-3 flex items-center gap-4 xl:mt-1 xl:gap-3"><div className="grid h-24 w-24 shrink-0 place-items-center rounded-full p-2 xl:h-[68px] xl:w-[68px] xl:p-1.5" style={{background:`conic-gradient(#4ade80 0 ${score}%,#18344e ${score}% 100%)`}}><div className="grid h-full w-full place-items-center rounded-full bg-[#071a31] text-center"><div><p className="text-2xl font-black xl:text-lg xl:leading-none">{score}%</p><p className="text-xs text-green-400 xl:text-[10px]">{score >= 80 ? t('web.backup.good') : score >= 50 ? t('web.backup.fair') : t('web.backup.needsSetup')}</p></div></div></div><div className="space-y-2 text-xs xl:space-y-0.5 xl:text-[11px]"><StatusLine ok={eligible > 0}>{eligible} {t('web.backup.devicesEligible')}</StatusLine><StatusLine ok={encryption}>{t('web.backup.encryptionActive')}</StatusLine><StatusLine ok={issues === 0}>{issues ? `${issues} blocking issue${issues === 1 ? '' : 's'}` : t('web.backup.noCriticalIssues')}</StatusLine><StatusLine ok={Boolean(lastBackup)}>{t('web.backup.lastBackup')} {lastBackup ? new Date(lastBackup).toLocaleDateString() : t('web.backup.never')}</StatusLine></div></div></div>;
}

function StorageOverview({percent, used, available, reserved, total}: any) {
  const {t} = useI18n();
  return <div className="border-[#1d3a5b] p-3 lg:border-r xl:px-3 xl:py-1"><p className="text-sm font-semibold text-blue-200 xl:text-xs">{t('web.backup.storageOverview')}</p><div className="mt-4 flex items-center gap-4 xl:mt-1 xl:gap-3"><div className="grid h-20 w-20 shrink-0 place-items-center rounded-full p-2 xl:h-[68px] xl:w-[68px] xl:p-1.5" style={{background:`conic-gradient(#3b82f6 0 ${percent}%,#18344e ${percent}% 100%)`}}><div className="grid h-full w-full place-items-center rounded-full bg-[#071a31] text-xl font-black xl:text-base">{percent}%</div></div><div className="min-w-0 flex-1 space-y-2 text-xs xl:space-y-0.5 xl:text-[11px]"><Legend color="bg-blue-500" label={t('web.backup.used')} value={formatBytes(used)} /><Legend color="bg-cyan-300" label={t('web.advanced.available')} value={formatBytes(available)} /><Legend color="bg-amber-400" label={t('web.advanced.reserved2')} value={formatBytes(reserved)} /><div className="border-t border-[#1d3a5b] pt-2 text-right xl:pt-0.5">{t('web.backup.total')} {formatBytes(total)}</div></div></div></div>;
}

function CurrentPlan({plan, total}: {plan: Plan; total: number}) {
  const {t} = useI18n();
  return <div className="border-[#1d3a5b] p-3 lg:border-r xl:px-3 xl:py-1"><p className="text-sm font-semibold text-blue-200 xl:text-xs">{t('web.backup.currentPlan')}</p><div className="mt-4 flex gap-3 xl:mt-1.5"><div className="grid h-10 w-10 place-items-center rounded-lg bg-green-500/20 text-green-400"><ShieldCheck className="h-6 w-6" /></div><div><p className="font-bold capitalize">{plan} {t('web.advanced.plan')}</p><p className="mt-1 text-xs text-slate-400 xl:mt-0 xl:text-[11px]">{formatBytes(total)} {t('web.backup.storage')}</p><p className="mt-1 text-xs text-slate-500 xl:mt-0 xl:text-[11px]">{t('web.backup.subscriptionActive')}</p></div></div><Link href="/billing" className="mt-4 block w-fit rounded-lg bg-[#18344e] px-4 py-2 text-xs font-semibold hover:bg-[#214764] xl:mt-1.5 xl:px-3 xl:py-1 xl:text-[11px]">{t('web.backup.managePlan')}</Link></div>;
}

function ProtectionStatus({encryption, agent, automatic}: {encryption: boolean; agent: boolean; automatic: boolean}) {
  const {t} = useI18n();
  return <div className="border-[#1d3a5b] p-3 lg:border-r xl:px-3 xl:py-1"><p className="text-sm font-semibold text-blue-200 xl:text-xs">{t('web.backup.protectionStatus')}</p><div className="mt-4 space-y-3 text-xs xl:mt-1 xl:space-y-0.5 xl:text-[11px]"><ValueLine label={t('web.backup.aes256GcmEncryption')} active={encryption} /><ValueLine label={t('web.backup.keyManagement')} active={encryption} /><ValueLine label={t('web.backup.backupAgent')} active={agent} /><ValueLine label={t('web.backup.autoBackup')} active={automatic} disabledText={t('web.deviceSecurityStatus.disabled')} /></div></div>;
}

function NextSchedule({value}: {value?: string | null}) {
  const {t} = useI18n();
  const date = value && !value.startsWith('Managed') ? new Date(value) : null;
  return <div className="p-3"><p className="text-sm font-semibold text-blue-200">{t('web.backendControls.nextScheduledBackup')}</p><div className="mt-4 flex gap-3"><div className="grid h-11 w-11 place-items-center rounded-lg bg-[#18344e]"><CalendarDays className="h-6 w-6" /></div><div><p className="font-bold text-blue-400">{date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : value || t('web.backendControls.notScheduled')}</p><p className="mt-1 text-xs text-slate-400">{t('web.backendControls.configuredPerDevicePolicy')}</p></div></div><Link href="/backup/advanced" className="mt-4 block text-xs font-semibold text-blue-400">{t('web.backup.viewSchedule')}</Link></div>;
}

function StatusLine({ok, children}: {ok: boolean; children: React.ReactNode}) {
  return <p className="flex items-center gap-2"><span className={`grid h-4 w-4 place-items-center rounded-full ${ok ? 'bg-green-500 text-slate-950' : 'bg-amber-400 text-slate-950'}`}>{ok ? <Check className="h-3 w-3" /> : '!'}</span>{children}</p>;
}
function Legend({color,label,value}:any){return <p className="flex items-center"><span className={`mr-2 h-2 w-2 rounded-sm ${color}`} />{label}<span className="ml-auto text-slate-200">{value}</span></p>}
function ValueLine({label,active,disabledText='Needs setup'}:any){
  const {t} = useI18n();return <p className="flex justify-between gap-2 text-slate-400"><span>{label}</span><span className={active?'text-green-400':'text-amber-400'}>{active?t('web.backup.active'):disabledText}</span></p>}

function ActionCard({icon: Icon,title,text,tone,onClick,id,active}:any){return <button id={id} onClick={onClick} className={`${active?'ring-2 ring-blue-400 ':''}${panel} group flex min-h-24 items-center gap-4 p-4 text-left transition hover:-translate-y-0.5 hover:border-blue-500/70 xl:min-h-0 xl:gap-3 xl:rounded-xl xl:px-3 xl:py-2`}><span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full xl:h-9 xl:w-9 ${tone==='violet'?'bg-violet-500/20 text-violet-300 shadow-[0_0_20px_rgba(139,92,246,.25)]':'bg-blue-500/20 text-blue-300 shadow-[0_0_20px_rgba(59,130,246,.25)]'}`}><Icon className="h-6 w-6 xl:h-5 xl:w-5" /></span><span className="min-w-0"><b className="text-sm xl:text-xs">{title}</b><small className="mt-1 block leading-5 text-slate-400 xl:mt-0 xl:truncate xl:text-[11px] xl:leading-4">{text}</small></span></button>}

function SnapshotsPanel({backups,loading,onDetails,onRestore}:any){
  const {t} = useI18n();return <div className={`${panel} overflow-hidden`}><SectionTitle action={<Link href="/backup/advanced" className="text-xs text-blue-400">{t('web.activity.viewAll')}</Link>}>{t('web.backendControls.recentBackupSnapshots')}</SectionTitle>{loading?<p className="p-8 text-center text-slate-400">{t('web.backendControls.loadingSnapshots')}</p>:backups.length===0?<p className="p-8 text-center text-slate-400">{t('web.backendControls.noBackupSnapshotsYetRegister')}</p>:<div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-xs"><thead className="bg-[#091c33] text-slate-300"><tr><th className="p-3">{t('web.backendControls.snapshotName')}</th><th className="p-3">{t('web.backendControls.sourceDevice')}</th><th className="p-3">{t('web.advanced.type')}</th><th className="p-3">{t('web.advanced.status')}</th><th className="p-3">{t('web.backendControls.files')}</th><th className="p-3">{t('web.backendControls.size')}</th><th className="p-3">{t('web.advanced.created')}</th><th className="p-3">{t('web.advanced.actions')}</th></tr></thead><tbody>{backups.slice(0,5).map((backup:DeviceBackup)=><tr key={backup.id} className="border-t border-[#18344e]"><td className="p-3"><p className="font-semibold">{String(backup.metadata?.label||`${backup.backupType} Backup`)}</p><p className="mt-1 max-w-36 truncate text-slate-500">{t('web.backendControls.snapshotId')} {backup.id}</p></td><td className="p-3"><p>{backup.device?.name||t('web.backendControls.registeredDevice')}</p><p className="mt-1 max-w-28 truncate text-slate-500">{backup.deviceId}</p></td><td className="p-3"><BackupBadge type={backup.backupType}/></td><td className="p-3"><StatusBadge status={backup.status}/></td><td className="p-3">{Number(backup.metadata?.fileCount||0).toLocaleString()}</td><td className="p-3">{formatBytes(backup.sizeBytes)}</td><td className="p-3">{new Date(backup.createdAt).toLocaleDateString()}<br/><span className="text-slate-500">{new Date(backup.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</span></td><td className="p-3"><div className="flex gap-1"><button aria-label={t('web.backendControls.viewSnapshot')} className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e]" onClick={()=>onDetails(backup)}><Eye className="h-3.5 w-3.5"/></button><button aria-label={t('web.backendControls.restoreSnapshot')} className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e]" onClick={()=>onRestore(backup)}><RotateCcw className="h-3.5 w-3.5"/></button><span className="grid h-7 w-7 place-items-center rounded-full bg-[#18344e]"><MoreHorizontal className="h-3.5 w-3.5"/></span></div></td></tr>)}</tbody></table></div>}</div>}

function BackupBadge({type}:{type:BackupType}){const color=type==='EVIDENCE'?'bg-violet-500/20 text-violet-300':type==='FULL'?'bg-slate-500/20 text-slate-200':'bg-blue-500/20 text-blue-300';return <Badge className={color}>{type}</Badge>}
function StatusBadge({status}:{status:string}){const color=status==='COMPLETED'?'bg-green-500/20 text-green-300':status==='FAILED'?'bg-red-500/20 text-red-300':'bg-blue-500/20 text-blue-300';return <Badge className={color}>{status}</Badge>}

function EligibleDevices({devices}:{devices:BackupEligibleDevice[]}){
  const {t} = useI18n();return <div className={`${panel} overflow-hidden`}><SectionTitle action={<Link href="/devices" className="text-xs text-blue-400">{t('web.activity.viewAll')}</Link>}>{t('web.backendControls.eligibleDevicesForTransfer')}</SectionTitle>{devices.length===0?<p className="p-6 text-sm text-slate-400">{t('web.backendControls.noRegisteredDevicesAreAvailable')}</p>:<div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">{devices.slice(0,4).map(device=><div key={device.id} className="rounded-xl border border-[#294866] bg-[#091c33] p-3"><div className="flex items-start gap-3"><span className="grid h-14 w-10 place-items-center rounded-lg bg-[#18344e]"><Smartphone className="h-7 w-7 text-blue-300"/></span><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-xs font-semibold">{device.name}</p><Badge className={device.eligible?'bg-green-500/20 text-green-300':'bg-red-500/20 text-red-300'}>{device.eligible?t('web.advanced.eligible'):t('web.backendControls.notEligible')}</Badge></div><p className="mt-1 truncate text-[10px] text-slate-500">{device.id}</p><p className="mt-1 text-[10px] text-slate-400">{device.model||device.platform}</p></div></div><p className={`mt-3 flex items-center gap-2 text-xs ${device.eligible?'text-green-400':'text-amber-300'}`}>{device.eligible?<CheckCircle2 className="h-4 w-4"/>:<XCircle className="h-4 w-4"/>}{device.eligible?`Available: ${formatBytes(device.availableBytes)}`:`Reason: ${device.exclusions[0]||'Policy restriction'}`}</p></div>)}</div>}<p className="border-t border-[#1d3a5b] px-4 py-3 text-[11px] text-slate-400">{t('web.backup.devicesInLostModeMissing')}</p></div>}

function LiveJobs({jobs}:{jobs:any[]}){
  const {t} = useI18n();return <div className={`${panel} overflow-hidden`}><SectionTitle action={<Link href="/backup/advanced" className="text-xs text-blue-400">{t('web.activity.viewAll')}</Link>}>{t('web.backendControls.liveBackupJobs')}</SectionTitle><div className="space-y-1 p-3">{jobs.length===0?<p className="p-4 text-sm text-slate-400">{t('web.backendControls.noActiveBackupJobs')}</p>:jobs.slice(0,4).map(job=><div key={job.id} className="flex items-center gap-3 border-b border-[#18344e] py-3 last:border-0"><span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500/15 text-blue-300"><CloudUpload className="h-4 w-4"/></span><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{job.backupType} {t('web.backendControls.backup')}</p><div className="mt-1 flex items-center gap-2"><progress className="h-1.5 flex-1 [&::-webkit-progress-bar]:bg-[#18344e] [&::-webkit-progress-value]:bg-blue-500" max={100} value={Number(job.progress||0)}/><span className="text-[10px]">{job.progress||0}%</span></div><p className="mt-1 text-[10px] text-slate-500">{job.status}</p></div><button className="grid h-8 w-8 place-items-center rounded-lg border border-[#294866]" aria-label={t('web.backup.pauseBackup')}><Pause className="h-3.5 w-3.5"/></button></div>)}</div></div>}

function StoragePlan({usage,percent}:any){
  const {t} = useI18n();return <div className={`${panel} overflow-hidden xl:shrink-0 xl:rounded-xl`}><SectionTitle action={<Link href="/billing" className="text-xs text-blue-400">{t('web.backup.managePlan')}</Link>}>{t('web.backup.storagePlan')}</SectionTitle><div className="p-4 xl:p-2.5"><div className="grid grid-cols-3 divide-x divide-[#1d3a5b] text-xs"><div><p className="text-slate-400">{t('web.backup.storageUsed')}</p><p className="mt-1 text-base font-semibold xl:mt-0 xl:text-sm">{formatBytes(usage?.usedBytes||0)}</p></div><div className="pl-4"><p className="text-slate-400">{t('web.advanced.available')}</p><p className="mt-1 text-base font-semibold xl:mt-0 xl:text-sm">{formatBytes(usage?.availableBytes||0)}</p></div><div className="pl-4"><p className="text-slate-400">{t('web.backup.total')}</p><p className="mt-1 text-base font-semibold xl:mt-0 xl:text-sm">{formatBytes(usage?.totalBytes||0)}</p></div></div><div className="mt-4 flex h-3 overflow-hidden rounded bg-[#18344e] xl:mt-2 xl:h-2"><span className="bg-blue-500" style={{width:`${percent}%`}}/><span className="bg-green-400/70" style={{width:`${Math.max(0,100-percent)}%`}}/></div><div className="mt-3 flex justify-between text-[11px] text-slate-400 xl:mt-1.5"><span>{usage?.overQuota?t('web.backup.storageLimitExceeded'):t('web.backup.storageIsWithinPlanLimits')}</span><Link href="/billing" className="text-blue-400">{t('web.backup.upgradeStorage')}</Link></div></div></div>}

function PolicySummary({readiness,devices}:any){
  const {t} = useI18n();return <div className={`${panel} overflow-hidden xl:shrink-0 xl:rounded-xl`}><SectionTitle action={<Link href="/backup/advanced" className="text-xs text-blue-400">{t('web.backup.manageAll')}</Link>}>{t('web.backup.backupPolicies')}</SectionTitle><div className="space-y-3 p-4 text-xs xl:space-y-1 xl:p-2.5 xl:text-[11px]"><ValueLine label={t('web.backup.automaticBackup')} active={Boolean(readiness?.automaticBackupEnabled)} disabledText={t('web.deviceSecurityStatus.disabled')}/><ValueLine label={t('web.backup.backupOnWiFiOnly')} active={Boolean(readiness?.automaticBackupEnabled)}/><p className="flex justify-between text-slate-400"><span>{t('web.backup.retentionPeriod')}</span><span className="text-slate-200">{t('web.backup.policyManaged')}</span></p><p className="flex justify-between text-slate-400"><span>{t('web.backup.eligibleDevices')}</span><span className="text-slate-200">{devices.filter((device:BackupEligibleDevice)=>device.eligible).length}</span></p></div></div>}

function QuickCreate({initialType,devices,availableBytes,close,submit}:any){
  const {t} = useI18n();const eligible=devices.filter((device:BackupEligibleDevice)=>device.eligible);const [deviceId,setDeviceId]=useState(eligible[0]?.id||'');const [backupType,setBackupType]=useState<BackupType>(initialType);const [label,setLabel]=useState('');const [saving,setSaving]=useState(false);async function finish(){setSaving(true);try{await submit({deviceId,backupType,encrypted:true,label:label||`${backupType} Backup`,categories:backupType==='EVIDENCE'?['Recovery evidence','Ownership records']:['Documents','Photos'],retentionDays:backupType==='EVIDENCE'?2555:90,networkPolicy:'WIFI_PREFERRED',reason:'Backup Center dashboard request'})}finally{setSaving(false)}}return <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3"><div className="max-h-[calc(100vh-1.5rem)] w-full max-w-md overflow-y-auto rounded-xl border border-[#294866] bg-[#071a31] p-4"><div className="flex items-start justify-between"><div><p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{t('web.backup.encryptedBackup')}</p><h2 className="mt-0.5 text-lg font-black">{t('web.advanced.createBackup')}</h2></div><Button variant="outline" className="border-[#294866]" onClick={close}><X className="h-4 w-4"/></Button></div><div className="mt-3 space-y-2.5"><label className="block text-xs font-semibold text-slate-300">{t('web.advanced.sourceDevice')}<select className={`${input} mt-1`} value={deviceId} onChange={event=>setDeviceId(event.target.value)}><option value="">{t('web.backup.selectEligibleDevice')}</option>{eligible.map((device:BackupEligibleDevice)=><option key={device.id} value={device.id}>{device.name} — {device.model||device.platform}</option>)}</select></label><label className="block text-xs font-semibold text-slate-300">{t('web.backup.backupType')}<select className={`${input} mt-1`} value={backupType} onChange={event=>setBackupType(event.target.value as BackupType)}><option value="FULL">{t('web.backup.fullBackup')}</option><option value="INCREMENTAL">{t('web.backup.incrementalSelectedFiles')}</option><option value="RECOVERY">{t('web.backup.emergencyRecovery')}</option><option value="EVIDENCE">{t('web.backup.evidencePreservation')}</option></select></label><label className="block text-xs font-semibold text-slate-300">{t('web.backup.snapshotName')}<input className={`${input} mt-1`} value={label} onChange={event=>setLabel(event.target.value)} placeholder={`${backupType} Backup`}/></label><div className="rounded-lg border border-green-500/20 bg-green-500/5 p-2.5 text-xs text-slate-300"><p className="flex items-center gap-2 text-green-300"><FileCheck2 className="h-4 w-4"/>{t('web.backup.aes256GcmClientSide')}</p><p className="mt-2">{t('web.backup.availablePurchasedStorage')} {formatBytes(availableBytes)}</p></div><Button className="w-full bg-blue-600 hover:bg-blue-500" disabled={!deviceId||saving} onClick={()=>void finish()}>{saving?t('web.backup.queuingEncryptedBackup'):t('web.advanced.createEncryptedBackup')}</Button></div></div></div>}

type Blocked = {title: string; intro: string; reasons: string[]; links: Array<{label: string; href: string}>; action?: {label: string; run: () => void}};

/** Says plainly why an action cannot go ahead, and what to do about it. Replaces a silent no-op or a message lost at the top of the page. */
function BlockedDialog({blocked, close}: {blocked: Blocked; close: () => void}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={blocked.title}>
      <div className="w-full max-w-md rounded-xl border border-[#294866] bg-[#071a31] p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-300"><AlertTriangle className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-black leading-5">{blocked.title}</h2>
            <p className="mt-1 text-xs leading-5 text-slate-300">{blocked.intro}</p>
          </div>
          <button type="button" aria-label="Close" onClick={close} className="grid h-7 w-7 place-items-center rounded-md text-slate-300 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <ul className="mt-3 space-y-1.5 rounded-lg border border-[#1d3a5b] bg-[#061427] p-3 text-xs leading-5 text-slate-200">
          {blocked.reasons.map(reason => <li key={reason} className="flex gap-2"><XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" /><span>{reason}</span></li>)}
        </ul>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {blocked.links.map(link => <Link key={link.href} href={link.href} className="inline-flex h-8 items-center rounded-lg border border-[#294866] px-3 text-xs font-bold text-blue-300 hover:bg-white/5">{link.label}</Link>)}
          {blocked.action ? <button type="button" onClick={blocked.action.run} className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-500">{blocked.action.label}</button> : null}
          <button type="button" onClick={close} className="h-8 rounded-lg border border-[#294866] px-3 text-xs font-bold text-slate-200 hover:bg-white/5">Close</button>
        </div>
      </div>
    </div>
  );
}

/** Transfer / restore a completed backup to a verified destination device. Replaces the browser pop-ups that asked for a device id and a password. */
function TransferDialog({backup, mode, close, submit}: {backup: DeviceBackup; mode: 'transfer' | 'restore'; close: () => void; submit: (payload: {backupId: string; targetDeviceId: string; currentPassword: string}) => Promise<void>}) {
  const [destinations, setDestinations] = useState<{eligible: BackupEligibleDevice[]; excluded: BackupEligibleDevice[]} | null>(null);
  const [targetId, setTargetId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    backupApi.eligibleDestinations(backup.id).then(result => { if (live) { setDestinations(result); setTargetId(result.eligible[0]?.id || ''); } }).catch(cause => live && setError(cause instanceof Error ? cause.message : 'Could not load destination devices.'));
    return () => { live = false; };
  }, [backup.id]);
  async function go() {
    setBusy(true);
    setError('');
    try { await submit({backupId: backup.id, targetDeviceId: targetId, currentPassword: password}); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The request failed.'); }
    finally { setBusy(false); }
  }
  const label = String(backup.metadata?.label || `${backup.backupType} Backup`);
  const none = destinations && destinations.eligible.length === 0;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" role="dialog" aria-modal="true" aria-label={mode === 'restore' ? 'Restore backup' : 'Transfer backup'}>
      <div className="max-h-[calc(100vh-1.5rem)] w-full max-w-md overflow-y-auto rounded-xl border border-[#294866] bg-[#071a31] p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">{mode === 'restore' ? 'Restore backup' : 'Transfer backup'}</p>
            <h2 className="mt-0.5 text-base font-black">{label}</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">{formatBytes(Number(backup.sizeBytes || 0))} · {new Date(backup.completedAt || backup.createdAt).toLocaleString()}</p>
          </div>
          <button type="button" aria-label="Close" onClick={close} className="grid h-7 w-7 place-items-center rounded-md text-slate-300 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-3 space-y-2.5">
          {!destinations && !error ? <p className="text-xs text-slate-400" role="status">Loading destination devices…</p> : null}
          {none ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs leading-5 text-amber-200">
              <p className="font-bold">No verified replacement device is available.</p>
              {destinations.excluded.map(device => <p key={device.id} className="text-slate-300">{device.name}: {device.exclusions.join('; ') || 'not eligible'}.</p>)}
              <Link href="/devices" className="mt-1 inline-block font-bold text-blue-300 hover:underline">Open My Devices</Link>
            </div>
          ) : null}
          {destinations && !none ? (
            <>
              <label className="block text-xs font-semibold text-slate-300">Destination device
                <select className={`${input} mt-1`} value={targetId} onChange={event => setTargetId(event.target.value)}>
                  {destinations.eligible.map(device => <option key={device.id} value={device.id}>{device.name} — {device.model || device.platform}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-300">Confirm with your account password
                <input type="password" autoComplete="current-password" className={`${input} mt-1`} value={password} onChange={event => setPassword(event.target.value)} />
              </label>
              <p className="text-[11px] leading-4 text-slate-400">This queues a verified restore to the chosen device. Nothing changes on the destination until it confirms.</p>
            </>
          ) : null}
          {error ? <p role="alert" className="text-xs font-semibold text-rose-300">{error}</p> : null}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className="h-8 rounded-lg border border-[#294866] px-3 text-xs font-bold text-slate-200 hover:bg-white/5">Cancel</button>
            {destinations && !none ? <button type="button" disabled={busy || !targetId || !password} onClick={() => void go()} className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50">{busy ? 'Queuing…' : mode === 'restore' ? 'Queue restore' : 'Queue transfer'}</button> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

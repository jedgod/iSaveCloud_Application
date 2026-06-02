'use client';

import React, {useEffect, useState} from 'react';
import {
  Archive,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  DatabaseBackup,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  XCircle,
  Users,
} from 'lucide-react';

import {AppShell} from '@/components/app-shell';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Checkbox} from '@/components/ui/checkbox';
import {useBackups} from '@/features/backups/hooks/useBackups';
import {getEntitlements} from '@/lib/entitlements';
import {
  canUseFeature,
  getPreferredPlanFromStorage,
  normalizePlan,
  type Plan,
} from '@/lib/feature-gating';
import {GatedButton} from '@/components/auth/gated-button';

export default function BackupsPage() {
  const {
    backups,
    stats,
    jobs,
    loading,
    refresh,
    createBackup,
    restoreBackup,
    deleteBackup,
  } = useBackups();

  const [openCreate, setOpenCreate] = useState(false);
  const [plan, setPlan] = useState<Plan>('free');

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (cancelled) {
          return;
        }

        setPlan(normalizePlan(data.plan?.id));
      })
      .catch(() => {
        if (!cancelled) {
          setPlan(getPreferredPlanFromStorage());
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const canCreateBackup = canUseFeature(plan, 'backup:basic');
  const canRestoreBackup = canUseFeature(plan, 'backup:basic');
  const canTeamBackupAccess = canUseFeature(plan, 'backup:team');

  return (
    <AppShell
      backgroundClassName="bg-slate-950 text-white"
      contentClassName="mx-auto max-w-7xl space-y-6 p-5 md:p-8">
      <header className="rounded-3xl border border-slate-800 bg-linear-to-r from-cyan-950/70 via-slate-900 to-blue-950/70 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-cyan-200">
              ISAVECLOUD BACKUP
            </p>
            <h1 className="mt-2 text-3xl font-black">Backup Center</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-300">
              Create encrypted device snapshots, preserve recovery evidence, and
              restore backups to another registered device.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              className="border-slate-700"
              onClick={() => void refresh()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Refresh
            </Button>

            <Button
              onClick={() => setOpenCreate(true)}
              className="bg-cyan-400 text-slate-950 hover:bg-cyan-300"
              disabled={!canCreateBackup}
              title={
                canCreateBackup
                  ? 'Backup management enabled'
                  : 'Upgrade to Basic to create backups'
              }>
              <UploadCloud className="mr-2 h-4 w-4" />
              Create Backup
            </Button>
          </div>
        </div>
        {!canCreateBackup ? (
          <p className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            Backup actions are currently disabled for your plan. Upgrade in
            Billing to enable backup creation and restore controls.
          </p>
        ) : null}
      </header>

      <section className="grid grid-cols-1 gap-2 md:grid-cols-3">
        <GatedButton
          plan={plan}
          feature="backup:basic"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white">
          <ArrowRightLeft className="h-4 w-4" />
          Transfer Backup
        </GatedButton>
        <GatedButton
          plan={plan}
          feature="backup:team"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white">
          <Users className="h-4 w-4" />
          Team Backup Access
        </GatedButton>
        <GatedButton
          plan={plan}
          feature="backup:agency"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white">
          <Building2 className="h-4 w-4" />
          Agency Backup Policy
        </GatedButton>
      </section>

      <section className="grid grid-cols-1 gap-3 md:grid-cols-5">
        <Stat
          icon={DatabaseBackup}
          label="Total"
          value={stats?.total ?? 0}
          helper="All snapshots"
        />
        <Stat
          icon={CheckCircle2}
          label="Completed"
          value={stats?.completed ?? 0}
          helper="Ready backups"
          tone="emerald"
        />
        <Stat
          icon={Loader2}
          label="Running"
          value={stats?.running ?? 0}
          helper="In progress"
          tone="cyan"
        />
        <Stat
          icon={XCircle}
          label="Failed"
          value={stats?.failed ?? 0}
          helper="Need attention"
          tone="red"
        />
        <Stat
          icon={HardDrive}
          label="Storage"
          value={`${stats?.totalGb ?? 0} GB`}
          helper="Encrypted volume"
          tone="purple"
        />
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-xl font-black">Backup Snapshots</h2>
              <p className="text-sm text-slate-400">{backups.length} records</p>
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950 p-8 text-center text-slate-400">
              Loading backups...
            </div>
          ) : backups.length === 0 ? (
            <EmptyBackups onCreate={() => setOpenCreate(true)} />
          ) : (
            <div className="space-y-3">
              {backups.map(backup => (
                <BackupRow
                  key={backup.id}
                  backup={backup}
                  canRestore={canRestoreBackup}
                  canManage={canTeamBackupAccess}
                  onRestore={() =>
                    void restoreBackup({
                      backupId: backup.id,
                      targetDeviceId: backup.deviceId,
                    })
                  }
                  onDelete={() => void deleteBackup(backup.id)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <BackupJobsPanel jobs={jobs} />

          <div className="rounded-3xl border border-slate-800 bg-slate-900/40 p-5">
            <h3 className="mb-3 text-lg font-black">Backup Security</h3>

            <div className="space-y-3">
              <SecurityItem
                icon={ShieldCheck}
                title="AES-256 Encryption"
                text="Backup payloads are encrypted before storage transit."
              />
              <SecurityItem
                icon={Archive}
                title="Evidence-Safe Snapshots"
                text="Recovery evidence snapshots remain immutable and auditable."
              />
              <SecurityItem
                icon={Download}
                title="Controlled Restore"
                text="Only completed backups can be restored to enrolled devices."
              />
            </div>
          </div>
        </div>
      </section>

      <CreateBackupModal
        open={openCreate}
        canManage={canCreateBackup}
        onOpenChange={setOpenCreate}
        onSubmit={async payload => {
          await createBackup(payload);
          setOpenCreate(false);
        }}
      />
    </AppShell>
  );
}

function Stat({icon: Icon, label, value, helper, tone = 'blue'}: any) {
  const tones: any = {
    blue: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
    emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    cyan: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
    red: 'bg-red-500/20 text-red-300 border-red-500/40',
    purple: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
      <div
        className={`mb-2 inline-flex items-center gap-2 rounded-lg border px-2 py-1 text-xs font-bold ${tones[tone]}`}>
        <Icon className="h-3.5 w-3.5" />
        {label}
      </div>
      <p className="text-2xl font-black text-white">{value}</p>
      <p className="text-xs text-slate-400">{helper}</p>
    </div>
  );
}

function BackupRow({backup, onRestore, onDelete, canRestore, canManage}: any) {
  const statusTone =
    backup.status === 'COMPLETED'
      ? 'bg-emerald-950 text-emerald-300'
      : backup.status === 'FAILED'
      ? 'bg-red-950 text-red-300'
      : backup.status === 'RUNNING'
      ? 'bg-cyan-950 text-cyan-300'
      : 'bg-slate-800 text-slate-300';

  return (
    <article className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800 bg-slate-950 p-4 md:grid-cols-[1fr_auto_auto_auto] md:items-center">
      <div>
        <h3 className="font-semibold text-white">{backup.backupType} Backup</h3>
        <p className="text-sm text-slate-400">
          Device: {backup.device?.name ?? backup.deviceId}
        </p>
        <p className="text-xs text-slate-500">
          {new Date(backup.createdAt).toLocaleString()}
        </p>
      </div>

      <Badge className={statusTone}>{backup.status}</Badge>

      <p className="text-sm text-slate-300">
        {Number(backup.sizeBytes ?? 0) > 0
          ? `${(Number(backup.sizeBytes) / 1024 / 1024).toFixed(2)} MB`
          : 'Pending'}
      </p>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="border-slate-700"
          onClick={onRestore}
          disabled={!canRestore}
          title={
            canRestore
              ? 'Restore backup'
              : 'Upgrade to Basic to restore backups'
          }>
          Restore
        </Button>

        <Button
          size="sm"
          variant="destructive"
          onClick={onDelete}
          disabled={!canManage}
          title={
            canManage
              ? 'Manage backup record'
              : 'Upgrade to Pro to manage backups'
          }>
          <Trash2 className="mr-1 h-4 w-4" />
          Delete
        </Button>
      </div>
    </article>
  );
}

function EmptyBackups({onCreate}: {onCreate: () => void}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-950/80 p-8 text-center">
      <p className="text-lg font-semibold text-white">No backups yet</p>
      <p className="mt-2 text-sm text-slate-400">
        Create your first encrypted device backup snapshot.
      </p>
      <Button
        className="mt-4 bg-cyan-400 text-slate-950 hover:bg-cyan-300"
        onClick={onCreate}>
        Create Backup
      </Button>
    </div>
  );
}

function BackupJobsPanel({jobs}: {jobs: any[]}) {
  return (
    <div className="rounded-3xl border border-slate-800 bg-slate-900/40 p-5">
      <h3 className="mb-3 text-lg font-black">Recent Backup Jobs</h3>

      <div className="space-y-2">
        {jobs.length === 0 ? (
          <p className="text-sm text-slate-400">No recent jobs.</p>
        ) : (
          jobs.slice(0, 6).map(job => (
            <div
              key={job.id}
              className="rounded-xl border border-slate-800 bg-slate-950 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">{job.backupType}</p>
                <Badge className="bg-slate-800 text-slate-300">
                  {job.status}
                </Badge>
              </div>

              <progress
                className="mt-2 h-2 w-full overflow-hidden rounded [&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:bg-cyan-400"
                max={100}
                value={Math.max(0, Math.min(100, Number(job.progress ?? 0)))}
              />

              <p className="mt-2 text-xs text-slate-400">
                {job.progress ?? 0}% complete
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function SecurityItem({icon: Icon, title, text}: any) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
      <div className="mb-1 flex items-center gap-2 text-cyan-300">
        <Icon className="h-4 w-4" />
        <p className="text-sm font-semibold text-white">{title}</p>
      </div>
      <p className="text-xs leading-5 text-slate-400">{text}</p>
    </div>
  );
}

function CreateBackupModal({
  open,
  canManage,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: any) => Promise<void>;
}) {
  const [deviceId, setDeviceId] = useState('');
  const [backupType, setBackupType] = useState('INCREMENTAL');
  const [encrypted, setEncrypted] = useState(true);
  const [reason, setReason] = useState('');

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-[#071224] p-5">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-cyan-200">
              BACKUP
            </p>
            <h3 className="text-xl font-black text-white">Create Backup</h3>
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="border-slate-700">
            Close
          </Button>
        </div>

        <div className="space-y-3">
          <input
            value={deviceId}
            onChange={e => setDeviceId(e.target.value)}
            placeholder="Device ID"
            className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 outline-none"
          />

          <select
            title="Backup type"
            value={backupType}
            onChange={e => setBackupType(e.target.value)}
            className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 outline-none">
            <option value="INCREMENTAL">Incremental Backup</option>
            <option value="FULL">Full Backup</option>
            <option value="EVIDENCE">Evidence Backup</option>
            <option value="RECOVERY">Recovery Backup</option>
          </select>

          <label className="flex items-center gap-2 text-sm text-slate-300">
            <Checkbox checked={encrypted} onCheckedChange={setEncrypted} />
            Encrypt backup snapshot
          </label>

          <textarea
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="Reason optional"
            className="min-h-24 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 outline-none"
          />

          <Button
            className="w-full bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            disabled={!canManage || !deviceId.trim()}
            title={
              canManage ? 'Queue backup job' : 'Upgrade to Pro to queue backups'
            }
            onClick={() =>
              void onSubmit({
                deviceId,
                backupType,
                encrypted,
                reason,
              })
            }>
            Queue Backup
          </Button>
        </div>
      </div>
    </div>
  );
}

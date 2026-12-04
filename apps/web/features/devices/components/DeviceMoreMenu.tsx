'use client';

import React, {useState} from 'react';
import {
  Activity,
  Battery,
  Cloud,
  Download,
  EllipsisVertical,
  FileCheck,
  FileText,
  Info,
  LockKeyhole,
  Network,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Siren,
  Trash2,
  Users,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {toast} from 'sonner';

import {deviceMoreApi} from '../services/device-more.api';
import {backupApi} from '@/features/backups/services/backup.api';
import {useI18n} from '@/components/i18n-provider';
import {OwnershipTransferPanel} from './OwnershipTransferPanel';

type ActivePanel =
  | 'details'
  | 'rename'
  | 'diagnostics'
  | 'security'
  | 'activity'
  | 'backup-settings'
  | 'recovery-settings'
  | 'battery'
  | 'network'
  | 'contacts'
  | 'transfer'
  | 'ownership-transfer'
  | 'ownership'
  | 'wipe'
  | 'freeze'
  | null;

export function DeviceMoreMenu({
  device,
  onChanged,
}: {
  device: any;
  onChanged?: () => void;
}) {
  const {t} = useI18n();
  const [panel, setPanel] = useState<ActivePanel>(null);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  async function openPanel(next: ActivePanel, loader?: () => Promise<any>) {
    setPanel(next);
    setData(null);

    if (loader) {
      setLoading(true);
      try {
        setData(await loader());
      } finally {
        setLoading(false);
      }
    }
  }

  async function quickAction(action: () => Promise<any>) {
    setLoading(true);
    try {
      await action();
      onChanged?.();
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex w-17.5 flex-col items-center gap-2 text-sm font-medium text-slate-200">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-700/60 bg-slate-800/60 text-slate-300">
              <EllipsisVertical className="h-5 w-5" />
            </span>
            <span>{t('web.deviceMoreMenu.more')}</span>
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          className="z-120 w-72 border-slate-300! bg-white! text-slate-900! opacity-100! shadow-2xl backdrop-blur-none!">
          <DropdownMenuLabel className="rounded-sm bg-slate-900! text-cyan-100! text-base font-black tracking-wide">
            {t('web.deviceMoreMenu.advancedDeviceActions')}
          </DropdownMenuLabel>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('details', () => deviceMoreApi.details(device.id))
            }>
            <Info className="mr-2 h-4 w-4 text-cyan-300" />
            {t('web.deviceMoreMenu.deviceDetails')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('rename')}>
            <Pencil className="mr-2 h-4 w-4 text-blue-300" />
            {t('web.deviceMoreMenu.renameDevice')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('diagnostics', () =>
                deviceMoreApi.diagnostics(device.id),
              )
            }>
            <Activity className="mr-2 h-4 w-4 text-emerald-300" />
            {t('web.deviceMoreMenu.deviceDiagnostics')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('security', () =>
                deviceMoreApi.securityStatus(device.id),
              )
            }>
            <ShieldAlert className="mr-2 h-4 w-4 text-orange-300" />
            {t('web.deviceMoreMenu.securityStatus')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('activity', () => deviceMoreApi.activityLog(device.id))
            }>
            <FileText className="mr-2 h-4 w-4 text-slate-300" />
            {t('web.deviceMoreMenu.viewActivityLog')}
          </DropdownMenuItem>

          <DropdownMenuSeparator className="bg-slate-800" />

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('backup-settings')}>
            <Cloud className="mr-2 h-4 w-4 text-purple-300" />
            {t('web.deviceMoreMenu.backupSettings')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('recovery-settings')}>
            <ShieldAlert className="mr-2 h-4 w-4 text-red-300" />
            {t('web.deviceMoreMenu.recoverySettings')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('battery')}>
            <Battery className="mr-2 h-4 w-4 text-yellow-300" />
            {t('web.deviceMoreMenu.batteryAnalytics')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('network')}>
            <Network className="mr-2 h-4 w-4 text-cyan-300" />
            {t('web.deviceMoreMenu.networkInformation')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('contacts')}>
            <Users className="mr-2 h-4 w-4 text-emerald-300" />
            {t('web.caseOverview.trustedContacts')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('transfer')}>
            <RefreshCw className="mr-2 h-4 w-4 text-blue-300" />
            {t('web.backup.transferBackup')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('ownership-transfer')}>
            <Users className="mr-2 h-4 w-4 text-purple-400" />
            Transfer ownership
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('ownership')}>
            <FileCheck className="mr-2 h-4 w-4 text-cyan-300" />
            {t('web.deviceMoreMenu.generateOwnershipProof')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              window.open(deviceMoreApi.exportReportUrl(device.id), '_blank')
            }>
            <Download className="mr-2 h-4 w-4 text-slate-300" />
            {t('web.deviceMoreMenu.exportDeviceReport')}
          </DropdownMenuItem>

          <DropdownMenuSeparator className="bg-slate-800" />

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              quickAction(() =>
                deviceMoreApi.backupNow(device.id, {
                  backupType: 'FULL',
                  encrypted: true,
                }),
              )
            }>
            <Cloud className="mr-2 h-4 w-4 text-purple-300" />
            {t('web.protection.backupNow')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              quickAction(() =>
                backupApi.create({
                  deviceId: device.id,
                  backupType: 'FULL',
                  encrypted: true,
                  reason: 'Manual backup from More menu',
                }),
              )
            }>
            <Cloud className="mr-2 h-4 w-4 text-cyan-300" />
            {t('web.advanced.createEncryptedBackup')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              quickAction(() =>
                deviceMoreApi.playSiren(device.id, {durationSeconds: '30'}),
              )
            }>
            <Siren className="mr-2 h-4 w-4 text-orange-300" />
            {t('web.deviceMoreMenu.playSiren')}
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('freeze')}>
            <LockKeyhole className="mr-2 h-4 w-4 text-red-300" />
            {t('web.deviceMoreMenu.secureFreeze')}
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => openPanel('wipe')}
            className="text-red-400">
            <ShieldAlert className="mr-2 h-4 w-4" />
            {t('web.deviceMoreMenu.factoryWipe')}
          </DropdownMenuItem>

          <DropdownMenuSeparator className="bg-slate-800" />

          <DropdownMenuItem
            onClick={() => quickAction(() => deviceMoreApi.remove(device.id))}
            className="text-red-400">
            <Trash2 className="mr-2 h-4 w-4" />
            {t('web.deviceMoreMenu.removeDevice')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={!!panel} onOpenChange={open => !open && setPanel(null)}>
        <DialogContent className="max-w-4xl border-slate-800 bg-[#071426] text-white">
          <DialogHeader>
            <DialogTitle>{getPanelTitle(panel)}</DialogTitle>
          </DialogHeader>

          {loading ? (
            <div className="p-8 text-slate-400">{t('web.deviceMoreMenu.loading')}</div>
          ) : (
            <MorePanel
              panel={panel}
              device={device}
              data={data}
              onClose={() => setPanel(null)}
              onChanged={onChanged}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MorePanel({
  panel,
  device,
  data,
  onClose,
  onChanged,
}: {
  panel: ActivePanel;
  device: any;
  data: any;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const {t} = useI18n();
  const [name, setName] = useState(device.name ?? '');
  const [verificationCode, setVerificationCode] = useState('');

  if (panel === 'rename') {
    return (
      <div className="space-y-4">
        <Input
          value={name}
          onChange={e => setName(e.target.value)}
          className="border-slate-700 bg-slate-950"
        />
        <Button
          onClick={async () => {
            await deviceMoreApi.rename(device.id, name);
            onChanged?.();
            onClose();
          }}
          className="bg-cyan-400 text-slate-950 hover:bg-cyan-300">
          {t('web.deviceMoreMenu.saveName')}
        </Button>
      </div>
    );
  }

  if (panel === 'details') {
    return <JsonPanel data={data} />;
  }
  if (panel === 'diagnostics') {
    return <JsonPanel data={data} />;
  }
  if (panel === 'security') {
    return <SecurityPanel data={data} />;
  }
  if (panel === 'activity') {
    return <ActivityLog data={data} />;
  }

  if (panel === 'backup-settings') {
    return (
      <SettingsPanel
        title={t('web.deviceMoreMenu.backupSettings')}
        items={[
          ['Encrypted snapshots', 'Enabled'],
          ['Automatic backup', 'Enabled'],
          ['Evidence backup', 'Available'],
        ]}
      />
    );
  }

  if (panel === 'recovery-settings') {
    return (
      <SettingsPanel
        title={t('web.deviceMoreMenu.recoverySettings')}
        items={[
          ['Lost Mode', 'Available'],
          [
            'Wipe protection',
            device.wipeProtectionEnabled ? 'Enabled' : 'Disabled',
          ],
          ['Monitoring', device.monitoringEnabled ? 'Enabled' : 'Disabled'],
        ]}
      />
    );
  }

  if (panel === 'battery') {
    return (
      <SettingsPanel
        title={t('web.deviceMoreMenu.batteryAnalytics')}
        items={[
          ['Current Battery', `${device.battery ?? 'N/A'}%`],
          ['Charging State', 'Unknown'],
          ['Last Reported', device.lastSeen ?? 'N/A'],
        ]}
      />
    );
  }

  if (panel === 'network') {
    return (
      <SettingsPanel
        title={t('web.deviceMoreMenu.networkInformation')}
        items={[
          ['Last Location', device.location ?? 'N/A'],
          ['Network Type', device.networkType ?? 'Unknown'],
          ['IP Changes', t('web.deviceMoreMenu.trackedInAuditLog')],
        ]}
      />
    );
  }

  if (panel === 'contacts') {
    return (
      <SettingsPanel
        title={t('web.caseOverview.trustedContacts')}
        items={[
          ['Primary Contact', 'Maria Cruz'],
          ['Recovery Notifications', 'Enabled'],
          ['Emergency Alerts', 'Available'],
        ]}
      />
    );
  }

  if (panel === 'ownership-transfer') {
    return <OwnershipTransferPanel deviceId={device.id} deviceName={device.name || 'this device'} />;
  }

  if (panel === 'transfer') {
    return (
      <ActionPanel
        title={t('web.backup.transferBackup')}
        description={t('web.deviceMoreMenu.restoreEncryptedBackupToAnother')}
        button={t('web.deviceMoreMenu.queueTransfer')}
        onClick={async () => {
          await deviceMoreApi.transferBackup(device.id, {
            backupId: 'latest',
            targetDeviceId: 'select-in-production',
          });
          onClose();
        }}
      />
    );
  }

  if (panel === 'ownership') {
    return (
      <ActionPanel
        title={t('web.deviceMoreMenu.generateOwnershipProof')}
        description={t('web.deviceMoreMenu.createAPoliceReadyOwnership')}
        button={t('web.deviceMoreMenu.generateProof')}
        onClick={async () => {
          const proof = await deviceMoreApi.ownershipProof(device.id);
          toast.success(`Ownership proof generated: ${proof.proofCode}`);
          onClose();
        }}
      />
    );
  }

  if (panel === 'freeze') {
    return (
      <ActionPanel
        title={t('web.deviceMoreMenu.secureFreeze')}
        danger
        description={t('web.deviceMoreMenu.disableAccountChangesSimUsage')}
        button={t('web.deviceMoreMenu.activateSecureFreeze')}
        onClick={async () => {
          await deviceMoreApi.secureFreeze(device.id, {
            disableAccountChanges: true,
            disableSimUsage: true,
            freezeAuthTokens: true,
          });
          onClose();
        }}
      />
    );
  }

  if (panel === 'wipe') {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-red-900 bg-red-950/30 p-4 text-red-200">
          {t('web.deviceMoreMenu.factoryWipeIsDestructiveAnd')}
        </div>

        <Input
          value={verificationCode}
          onChange={e => setVerificationCode(e.target.value)}
          placeholder={t('web.deviceMoreMenu.typeConfirmWipe')}
          className="border-slate-700 bg-slate-950"
        />

        <Button
          className="bg-red-600 hover:bg-red-500"
          onClick={async () => {
            await deviceMoreApi.wipe(device.id, {
              verificationCode,
              reason: 'User requested wipe from More menu',
            });
            onClose();
          }}>
          {t('web.deviceMoreMenu.queueFactoryWipe')}
        </Button>
      </div>
    );
  }

  return null;
}

function getPanelTitle(panel: ActivePanel) {
  const titles: Record<string, string> = {
    details: 'Device Details',
    rename: 'Rename Device',
    diagnostics: 'Device Diagnostics',
    security: 'Security Status',
    activity: 'Activity Log',
    'backup-settings': 'Backup Settings',
    'recovery-settings': 'Recovery Settings',
    battery: 'Battery Analytics',
    network: 'Network Information',
    contacts: 'Trusted Contacts',
    transfer: 'Transfer Backup',
    'ownership-transfer': 'Transfer ownership',
    ownership: 'Ownership Proof',
    wipe: 'Factory Wipe',
    freeze: 'Secure Freeze',
  };

  return panel ? titles[panel] : 'Device Action';
}

function JsonPanel({data}: {data: any}) {
  return (
    <pre className="max-h-130 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-300">
      {JSON.stringify(data, null, 2)}
    </pre>
  );
}

function SecurityPanel({data}: {data: any}) {
  const {t} = useI18n();
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <p className="text-sm text-slate-400">{t('web.settings.securityScore')}</p>
        <p className="text-5xl font-black text-cyan-300">{data?.score ?? 0}%</p>
      </div>
      <JsonPanel data={data} />
    </div>
  );
}

function ActivityLog({data}: {data: any[]}) {
  return (
    <div className="space-y-3">
      {(data ?? []).map(item => (
        <div
          key={item.id}
          className="rounded-xl border border-slate-800 bg-slate-950 p-4">
          <p className="font-semibold">{item.action}</p>
          <p className="text-xs text-slate-400">
            {new Date(item.createdAt).toLocaleString()}
          </p>
        </div>
      ))}
    </div>
  );
}

function SettingsPanel({
  title,
  items,
}: {
  title: string;
  items: [string, string][];
}) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <h3 className="mb-4 text-lg font-bold">{title}</h3>
      <div className="space-y-3">
        {items.map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <span className="text-slate-400">{label}</span>
            <Badge className="bg-slate-800 text-slate-200">{value}</Badge>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActionPanel({
  title,
  description,
  button,
  onClick,
  danger,
}: {
  title: string;
  description: string;
  button: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div
        className={
          danger
            ? 'rounded-xl border border-red-900 bg-red-950/30 p-4'
            : 'rounded-xl border border-slate-800 bg-slate-900/70 p-4'
        }>
        <h3 className="font-bold">{title}</h3>
        <p className="mt-2 text-sm text-slate-400">{description}</p>
      </div>

      <Button
        onClick={onClick}
        className={
          danger
            ? 'bg-red-600 hover:bg-red-500'
            : 'bg-cyan-400 text-slate-950 hover:bg-cyan-300'
        }>
        {button}
      </Button>
    </div>
  );
}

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
            <span>More</span>
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          className="z-120 w-72 border-slate-300! bg-white! text-slate-900! opacity-100! shadow-2xl backdrop-blur-none!">
          <DropdownMenuLabel className="rounded-sm bg-slate-900! text-cyan-100! text-base font-black tracking-wide">
            Advanced Device Actions
          </DropdownMenuLabel>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('details', () => deviceMoreApi.details(device.id))
            }>
            <Info className="mr-2 h-4 w-4 text-cyan-300" />
            Device Details
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('rename')}>
            <Pencil className="mr-2 h-4 w-4 text-blue-300" />
            Rename Device
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('diagnostics', () =>
                deviceMoreApi.diagnostics(device.id),
              )
            }>
            <Activity className="mr-2 h-4 w-4 text-emerald-300" />
            Device Diagnostics
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('security', () =>
                deviceMoreApi.securityStatus(device.id),
              )
            }>
            <ShieldAlert className="mr-2 h-4 w-4 text-orange-300" />
            Security Status
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              openPanel('activity', () => deviceMoreApi.activityLog(device.id))
            }>
            <FileText className="mr-2 h-4 w-4 text-slate-300" />
            View Activity Log
          </DropdownMenuItem>

          <DropdownMenuSeparator className="bg-slate-800" />

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('backup-settings')}>
            <Cloud className="mr-2 h-4 w-4 text-purple-300" />
            Backup Settings
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('recovery-settings')}>
            <ShieldAlert className="mr-2 h-4 w-4 text-red-300" />
            Recovery Settings
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('battery')}>
            <Battery className="mr-2 h-4 w-4 text-yellow-300" />
            Battery Analytics
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('network')}>
            <Network className="mr-2 h-4 w-4 text-cyan-300" />
            Network Information
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('contacts')}>
            <Users className="mr-2 h-4 w-4 text-emerald-300" />
            Trusted Contacts
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('transfer')}>
            <RefreshCw className="mr-2 h-4 w-4 text-blue-300" />
            Transfer Backup
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('ownership')}>
            <FileCheck className="mr-2 h-4 w-4 text-cyan-300" />
            Generate Ownership Proof
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              window.open(deviceMoreApi.exportReportUrl(device.id), '_blank')
            }>
            <Download className="mr-2 h-4 w-4 text-slate-300" />
            Export Device Report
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
            Backup Now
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
            Create Encrypted Backup
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() =>
              quickAction(() =>
                deviceMoreApi.playSiren(device.id, {durationSeconds: '30'}),
              )
            }>
            <Siren className="mr-2 h-4 w-4 text-orange-300" />
            Play Siren
          </DropdownMenuItem>

          <DropdownMenuItem
            className="bg-white! text-slate-900! hover:bg-slate-100!"
            onClick={() => openPanel('freeze')}>
            <LockKeyhole className="mr-2 h-4 w-4 text-red-300" />
            Secure Freeze
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => openPanel('wipe')}
            className="text-red-400">
            <ShieldAlert className="mr-2 h-4 w-4" />
            Factory Wipe
          </DropdownMenuItem>

          <DropdownMenuSeparator className="bg-slate-800" />

          <DropdownMenuItem
            onClick={() => quickAction(() => deviceMoreApi.remove(device.id))}
            className="text-red-400">
            <Trash2 className="mr-2 h-4 w-4" />
            Remove Device
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={!!panel} onOpenChange={open => !open && setPanel(null)}>
        <DialogContent className="max-w-4xl border-slate-800 bg-[#071426] text-white">
          <DialogHeader>
            <DialogTitle>{getPanelTitle(panel)}</DialogTitle>
          </DialogHeader>

          {loading ? (
            <div className="p-8 text-slate-400">Loading...</div>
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
          Save Name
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
        title="Backup Settings"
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
        title="Recovery Settings"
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
        title="Battery Analytics"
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
        title="Network Information"
        items={[
          ['Last Location', device.location ?? 'N/A'],
          ['Network Type', device.networkType ?? 'Unknown'],
          ['IP Changes', 'Tracked in audit log'],
        ]}
      />
    );
  }

  if (panel === 'contacts') {
    return (
      <SettingsPanel
        title="Trusted Contacts"
        items={[
          ['Primary Contact', 'Maria Cruz'],
          ['Recovery Notifications', 'Enabled'],
          ['Emergency Alerts', 'Available'],
        ]}
      />
    );
  }

  if (panel === 'transfer') {
    return (
      <ActionPanel
        title="Transfer Backup"
        description="Restore encrypted backup to another registered device."
        button="Queue Transfer"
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
        title="Generate Ownership Proof"
        description="Create a police-ready ownership proof record for this device."
        button="Generate Proof"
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
        title="Secure Freeze"
        danger
        description="Disable account changes, SIM usage, and freeze auth tokens where supported."
        button="Activate Secure Freeze"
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
          Factory wipe is destructive and requires high verification.
        </div>

        <Input
          value={verificationCode}
          onChange={e => setVerificationCode(e.target.value)}
          placeholder="Type CONFIRM-WIPE"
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
          Queue Factory Wipe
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
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <p className="text-sm text-slate-400">Security Score</p>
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

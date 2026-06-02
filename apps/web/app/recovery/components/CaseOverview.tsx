'use client';

import React from 'react';
import {
  Shield,
  Lock,
  RefreshCw,
  Volume2,
  Users,
  XCircle,
  Download,
  ShieldCheck,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/components/ui/tabs';

type RecoveryCase = {
  id?: string;
  type?: string;
  status?: string;
  policeCaseNo?: string;
  description?: string;
  openedAt?: string;
  updatedAt?: string;
  createdAt?: string;
  device?: {
    name?: string;
    model?: string;
    type?: string;
    osVersion?: string;
    serialNumber?: string;
  };
};

type Backup = {
  id: string;
  createdAt?: string;
};

type Contact = {
  id?: string;
  name?: string;
  email?: string;
  phone?: string;
  lastNotifiedAt?: string;
};

type CaseOverviewProps = {
  activeCase: RecoveryCase | null;
  backups: Backup[];
  trustedContacts: Contact[];
  onNotifyContacts: () => void;
  onDownloadBackup: (backupId: string) => void;
  onDownloadPoliceReport: () => void;
  onDownloadEvidenceZip: () => void;
  onViewDevice: () => void;
  onOpenCaseWorkspace?: () => void;
  onEditCase?: () => void;
  onLockDevice?: () => void;
  onRefreshLocation?: () => void;
  onPlaySound?: () => void;
  onStopLostMode?: () => void;
  onManageContacts?: () => void;
  evidenceContent?: React.ReactNode;
  locationContent?: React.ReactNode;
  backupContent?: React.ReactNode;
  auditContent?: React.ReactNode;
};

function formatTimestamp(value?: string) {
  if (!value) {
    return 'N/A';
  }

  return new Date(value).toLocaleString();
}

export default function CaseOverview({
  activeCase,
  backups,
  trustedContacts,
  onNotifyContacts,
  onDownloadBackup,
  onDownloadPoliceReport,
  onDownloadEvidenceZip,
  onViewDevice,
  onOpenCaseWorkspace,
  onEditCase,
  onLockDevice,
  onRefreshLocation,
  onPlaySound,
  onStopLostMode,
  onManageContacts,
  evidenceContent,
  locationContent,
  backupContent,
  auditContent,
}: CaseOverviewProps) {
  const tabTriggerClass =
    'data-[state=active]:border-b-2 data-[state=active]:border-cyan-400 data-[state=active]:text-cyan-300';
  const latestBackup = backups[0] ?? null;
  const openedAt = formatTimestamp(
    activeCase?.openedAt ?? activeCase?.createdAt,
  );
  const updatedAt = formatTimestamp(
    activeCase?.updatedAt ?? activeCase?.openedAt ?? activeCase?.createdAt,
  );
  const caseStatus =
    activeCase?.status === 'OPEN' ? 'Open' : activeCase?.status ?? 'Open';
  const deviceStatus =
    activeCase?.status === 'OPEN'
      ? 'Lost Mode Active'
      : activeCase?.status ?? 'Lost Mode Active';
  const contacts =
    trustedContacts.length > 0
      ? trustedContacts
      : [
          {
            name: 'Maria Cruz',
            phone: '+1 555-123-4567',
            lastNotifiedAt: new Date().toISOString(),
          },
          {name: 'Carlos Cruz', email: 'carlos@example.com'},
        ];

  return (
    <>
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-white shadow-2xl">
        <Tabs defaultValue="overview" className="w-full">
          <TabsList className="mb-4 flex h-auto justify-start gap-8 bg-transparent p-0">
            <TabsTrigger className={tabTriggerClass} value="overview">
              Case Overview
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="evidence">
              Evidence Timeline
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="location">
              Location Timeline
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="backup">
              Backup & Restore
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="audit">
              Audit Dashboard
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="grid grid-cols-12 gap-4">
              <Panel title="Case Information">
                <InfoRow label="Type" value={activeCase?.type ?? 'Stolen'} />
                <InfoRow
                  label="Case Status"
                  value={caseStatus}
                  badge="danger"
                />
                <InfoRow
                  label="Police Case No."
                  value={activeCase?.policeCaseNo ?? 'SF-24-56789'}
                />
                <InfoRow
                  label="Description"
                  value={
                    activeCase?.description ?? 'Device stolen from vehicle.'
                  }
                />
                <InfoRow label="Opened At" value={openedAt} />
                <InfoRow label="Last Updated" value={updatedAt} />

                <Button
                  variant="outline"
                  className="mt-6 w-full border-cyan-500/50 bg-cyan-950/20 text-cyan-200 hover:bg-cyan-950/40"
                  onClick={onOpenCaseWorkspace}>
                  Open Case Workspace
                </Button>

                <Button
                  variant="outline"
                  className="mt-2 w-full border-slate-700 bg-transparent"
                  onClick={onEditCase}>
                  Edit Case
                </Button>
              </Panel>

              <Panel title="Device Information">
                <InfoRow
                  label="Device Name"
                  value={activeCase?.device?.name ?? 'iPhone 14 Pro Max'}
                />
                <InfoRow
                  label="Model"
                  value={
                    activeCase?.device?.model ??
                    activeCase?.device?.type ??
                    'A2894'
                  }
                />
                <InfoRow
                  label="OS Version"
                  value={activeCase?.device?.osVersion ?? 'iOS 17.4.1'}
                />
                <InfoRow
                  label="Serial Number"
                  value={activeCase?.device?.serialNumber ?? 'F2LW12ABCD'}
                />
                <InfoRow label="Status" value={deviceStatus} badge="danger" />
                <InfoRow label="Monitoring" value="Active" badge="success" />

                <Button
                  variant="outline"
                  className="mt-8 w-full border-slate-700 bg-transparent"
                  onClick={onViewDevice}>
                  View Device
                </Button>
              </Panel>

              <Panel title="Available Actions">
                <ActionRow
                  icon={Lock}
                  title="Lock Device"
                  note="Issue secure lock command"
                  onClick={onLockDevice}
                />
                <ActionRow
                  icon={RefreshCw}
                  title="Refresh Location"
                  note="Get latest location"
                  onClick={onRefreshLocation}
                />
                <ActionRow
                  icon={Volume2}
                  title="Play Sound"
                  note="Send remote alert"
                  muted={false}
                  onClick={onPlaySound}
                />
                <ActionRow
                  icon={Users}
                  title="Notify Trusted Contacts"
                  note="Send alerts"
                  onClick={onNotifyContacts}
                />

                <Button
                  className="mt-8 w-full justify-between border border-red-900 bg-red-950/40 text-red-400 hover:bg-red-950/60"
                  onClick={onStopLostMode}>
                  <span className="flex items-center gap-2">
                    <XCircle className="h-4 w-4" />
                    Stop Lost Mode
                  </span>
                  <span className="text-xs">Requires verification</span>
                </Button>
              </Panel>

              <div className="col-span-12 rounded-xl border border-slate-800 bg-slate-950/30 p-5 lg:col-span-3">
                <h3 className="mb-3 text-lg font-bold">Quick Downloads</h3>

                <div className="space-y-2">
                  <DownloadRow
                    title="Cloud Backup (Latest)"
                    meta={
                      latestBackup?.createdAt
                        ? formatTimestamp(latestBackup.createdAt)
                        : 'May 20, 2024 10:40 AM'
                    }
                    onClick={() =>
                      latestBackup && onDownloadBackup(latestBackup.id)
                    }
                    disabled={!latestBackup}
                  />
                  <DownloadRow
                    title="Police Report (PDF)"
                    meta="Generated from this case"
                    onClick={onDownloadPoliceReport}
                  />
                  <DownloadRow
                    title="Evidence Package (ZIP)"
                    meta="Logs, timeline, metadata"
                    onClick={onDownloadEvidenceZip}
                  />
                </div>

                <div className="my-4 h-px bg-slate-800" />

                <h3 className="mb-4 text-lg font-bold">Trusted Contacts</h3>

                {contacts.slice(0, 2).map((contact, index) => (
                  <ContactRow
                    key={contact.id ?? `${contact.name ?? 'contact'}-${index}`}
                    name={contact.name ?? 'Trusted Contact'}
                    value={
                      contact.phone ?? contact.email ?? 'No contact method'
                    }
                    status={contact.lastNotifiedAt ? 'Notified' : 'Pending'}
                  />
                ))}

                <Button
                  variant="outline"
                  className="mt-3 w-full border-slate-700 bg-transparent"
                  onClick={onManageContacts}>
                  Manage Contacts
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="evidence">
            {evidenceContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                No evidence data available.
              </div>
            )}
          </TabsContent>

          <TabsContent value="location">
            {locationContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                No location data available.
              </div>
            )}
          </TabsContent>

          <TabsContent value="backup">
            {backupContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                No backup data available.
              </div>
            )}
          </TabsContent>

          <TabsContent value="audit">
            {auditContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                No audit data available.
              </div>
            )}
          </TabsContent>
        </Tabs>
      </section>

      <section className="mt-5 grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-white md:grid-cols-3">
        <FooterItem
          icon={Shield}
          title="Consent-Based Recovery"
          text="All actions require prior user consent and lawful use only."
          green
        />
        <FooterItem
          icon={Lock}
          title="Your Data is Encrypted"
          text="End-to-end encrypted and stored securely."
        />
        <FooterItem
          icon={ShieldCheck}
          title="Evidence is Immutable"
          text="Audit trails cannot be altered or deleted."
        />
      </section>
    </>
  );
}

function Panel({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <div className="col-span-12 rounded-xl border border-slate-800 bg-slate-950/30 p-5 lg:col-span-3">
      <h3 className="mb-5 text-lg font-bold">{title}</h3>
      <div className="space-y-4 text-sm">{children}</div>
    </div>
  );
}

function InfoRow({
  label,
  value,
  badge,
}: {
  label: string;
  value: string;
  badge?: 'success' | 'danger';
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-slate-400">{label}</span>
      {badge ? (
        <Badge
          className={
            badge === 'success'
              ? 'bg-emerald-950 text-emerald-300'
              : 'bg-red-950 text-red-300'
          }>
          {value}
        </Badge>
      ) : (
        <span className="text-right text-slate-200">{value}</span>
      )}
    </div>
  );
}

function ActionRow({
  icon: Icon,
  title,
  note,
  muted,
  onClick,
}: {
  icon: React.ComponentType<{className?: string}>;
  title: string;
  note: string;
  muted?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      variant="outline"
      className="h-12 w-full justify-between border-slate-800 bg-slate-900/60 hover:bg-slate-800"
      onClick={onClick}>
      <span className="flex items-center gap-3">
        <Icon
          className={`h-5 w-5 ${muted ? 'text-slate-500' : 'text-cyan-300'}`}
        />
        {title}
      </span>
      <span className="text-xs text-slate-400">{note}</span>
    </Button>
  );
}

function DownloadRow({
  title,
  meta,
  onClick,
  disabled,
}: {
  title: string;
  meta: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-slate-400">{meta}</p>
      </div>
      <Button
        size="icon"
        variant="outline"
        className="border-slate-700 bg-transparent"
        onClick={onClick}
        disabled={disabled}>
        <Download className="h-4 w-4 text-cyan-300" />
      </Button>
    </div>
  );
}

function ContactRow({
  name,
  value,
  status,
}: {
  name: string;
  value: string;
  status: 'Notified' | 'Pending';
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <Users className="h-5 w-5 text-slate-300" />
      <div className="flex-1">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-slate-400">{value}</p>
      </div>
      <Badge
        className={
          status === 'Notified'
            ? 'bg-emerald-950 text-emerald-300'
            : 'bg-yellow-950 text-yellow-300'
        }>
        {status}
      </Badge>
    </div>
  );
}

function FooterItem({
  icon: Icon = Shield,
  title,
  text,
  green,
}: {
  icon?: React.ElementType;
  title: string;
  text: string;
  green?: boolean;
}) {
  return (
    <div className="flex items-center gap-4">
      <Icon
        className={`h-8 w-8 ${green ? 'text-emerald-300' : 'text-slate-200'}`}
      />
      <div>
        <p className={green ? 'font-bold text-emerald-300' : 'font-bold'}>
          {title}
        </p>
        <p className="text-sm text-slate-400">{text}</p>
      </div>
    </div>
  );
}

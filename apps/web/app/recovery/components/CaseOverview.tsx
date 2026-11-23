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
import {useI18n} from '@/components/i18n-provider';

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
  const {t, tx} = useI18n();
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
      ? t('web.devices.lostModeActive')
      : activeCase?.status ?? t('web.devices.lostModeActive');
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
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-white shadow-2xl xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:rounded-xl xl:p-3">
        <Tabs defaultValue="overview" className="w-full xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
          <TabsList className="mb-4 flex h-auto justify-start gap-8 bg-transparent p-0 xl:mb-2 xl:shrink-0 xl:gap-6 xl:text-xs">
            <TabsTrigger className={tabTriggerClass} value="overview">
              {t('web.caseOverview.caseOverview')}
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="evidence">
              {t('web.caseOverview.evidenceTimeline')}
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="location">
              {t('web.caseOverview.locationTimeline')}
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="backup">
              {t('web.caseOverview.backupRestore')}
            </TabsTrigger>
            <TabsTrigger className={tabTriggerClass} value="audit">
              {t('web.caseOverview.auditDashboard')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            <div className="grid grid-cols-12 gap-4 xl:gap-2.5">
              <Panel title={t('web.caseOverview.caseInformation')} sample={!activeCase}>
                <InfoRow label={t('web.advanced.type')} value={activeCase?.type ?? 'Stolen'} />
                <InfoRow
                  label={t('web.caseOverview.caseStatus')}
                  value={caseStatus}
                  badge="danger"
                />
                <InfoRow
                  label={t('web.caseOverview.policeCaseNo')}
                  value={activeCase?.policeCaseNo ?? 'SF-24-56789'}
                />
                <InfoRow
                  label={t('web.caseOverview.description')}
                  value={
                    activeCase?.description ?? t('web.caseOverview.deviceStolenFromVehicle')
                  }
                />
                <InfoRow label={t('web.caseOverview.openedAt')} value={openedAt} />
                <InfoRow label={t('web.caseOverview.lastUpdated')} value={updatedAt} />

                <Button
                  variant="outline"
                  className="mt-6 w-full border-cyan-500/50 bg-cyan-950/20 text-cyan-200 hover:bg-cyan-950/40 xl:mt-2 xl:h-8 xl:text-xs"
                  onClick={onOpenCaseWorkspace}>
                  {t('web.caseOverview.openCaseWorkspace')}
                </Button>

                <Button
                  variant="outline"
                  className="mt-2 w-full border-slate-700 bg-transparent xl:mt-1 xl:h-8 xl:text-xs"
                  onClick={onEditCase}>
                  {t('web.caseOverview.editCase')}
                </Button>
              </Panel>

              <Panel title={t('web.caseOverview.deviceInformation')} sample={!activeCase}>
                <InfoRow
                  label={t('web.caseOverview.deviceName')}
                  value={activeCase?.device?.name ?? 'iPhone 14 Pro Max'}
                />
                <InfoRow
                  label={t('web.caseOverview.model')}
                  value={
                    activeCase?.device?.model ??
                    activeCase?.device?.type ??
                    'A2894'
                  }
                />
                <InfoRow
                  label={t('web.caseOverview.osVersion')}
                  value={activeCase?.device?.osVersion ?? 'iOS 17.4.1'}
                />
                <InfoRow
                  label={t('web.caseOverview.serialNumber')}
                  value={activeCase?.device?.serialNumber ?? 'F2LW12ABCD'}
                />
                <InfoRow label={t('web.advanced.status')} value={deviceStatus} badge="danger" />
                <InfoRow label={t('web.caseOverview.monitoring')} value="Active" badge="success" />

                <Button
                  variant="outline"
                  className="mt-8 w-full border-slate-700 bg-transparent xl:mt-2 xl:h-8 xl:text-xs"
                  onClick={onViewDevice}>
                  {t('web.caseOverview.viewDevice')}
                </Button>
              </Panel>

              <Panel title={t('web.caseOverview.availableActions')}>
                <ActionRow
                  icon={Lock}
                  title={t('web.advanced.lockDevice2')}
                  note={t('web.caseOverview.issueSecureLockCommand')}
                  onClick={onLockDevice}
                />
                <ActionRow
                  icon={RefreshCw}
                  title={t('web.caseOverview.refreshLocation')}
                  note={t('web.caseOverview.getLatestLocation')}
                  onClick={onRefreshLocation}
                />
                <ActionRow
                  icon={Volume2}
                  title={t('web.caseOverview.playSound')}
                  note={t('web.caseOverview.sendRemoteAlert')}
                  muted={false}
                  onClick={onPlaySound}
                />
                <ActionRow
                  icon={Users}
                  title={t('web.caseOverview.notifyTrustedContacts')}
                  note={t('web.caseOverview.sendAlerts')}
                  onClick={onNotifyContacts}
                />

                <Button
                  className="mt-8 w-full justify-between border border-red-900 bg-red-950/40 text-red-400 hover:bg-red-950/60 xl:mt-2 xl:h-8 xl:text-xs"
                  onClick={onStopLostMode}>
                  <span className="flex items-center gap-2">
                    <XCircle className="h-4 w-4" />
                    {t('web.caseOverview.stopLostMode')}
                  </span>
                  <span className="text-xs">{t('web.caseOverview.requiresVerification')}</span>
                </Button>
              </Panel>

              <div className="col-span-12 rounded-xl border border-slate-800 bg-slate-950/30 p-5 lg:col-span-3 xl:p-3">
                <h3 className="mb-3 text-lg font-bold xl:mb-1.5 xl:text-sm">{t('web.caseOverview.quickDownloads')}</h3>

                <div className="space-y-2 xl:space-y-1">
                  <DownloadRow
                    title={t('web.caseOverview.cloudBackupLatest')}
                    meta={
                      latestBackup?.createdAt
                        ? formatTimestamp(latestBackup.createdAt)
                        : t('web.caseOverview.may2020241040')
                    }
                    onClick={() =>
                      latestBackup && onDownloadBackup(latestBackup.id)
                    }
                    disabled={!latestBackup}
                  />
                  <DownloadRow
                    title={t('web.caseOverview.policeReportPdf')}
                    meta={t('web.caseOverview.generatedFromThisCase')}
                    onClick={onDownloadPoliceReport}
                  />
                  <DownloadRow
                    title={t('web.caseOverview.evidencePackageZip')}
                    meta={t('web.caseOverview.logsTimelineMetadata')}
                    onClick={onDownloadEvidenceZip}
                  />
                </div>

                <div className="my-4 h-px bg-slate-800 xl:my-2" />

                <h3 className="mb-4 flex items-center justify-between text-lg font-bold xl:mb-1.5 xl:text-sm">
                  {t('web.caseOverview.trustedContacts')}
                  {trustedContacts.length === 0 ? (
                    <span className="rounded bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                      {tx('Sample data')}
                    </span>
                  ) : null}
                </h3>

                {contacts.slice(0, 2).map((contact, index) => (
                  <ContactRow
                    key={contact.id ?? `${contact.name ?? 'contact'}-${index}`}
                    name={contact.name ?? 'Trusted Contact'}
                    value={
                      contact.phone ?? contact.email ?? t('web.caseOverview.noContactMethod')
                    }
                    status={contact.lastNotifiedAt ? 'Notified' : 'Pending'}
                  />
                ))}

                <Button
                  variant="outline"
                  className="mt-3 w-full border-slate-700 bg-transparent xl:mt-1 xl:h-8 xl:text-xs"
                  onClick={onManageContacts}>
                  {t('web.caseOverview.manageContacts')}
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="evidence" className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            {evidenceContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                {t('web.caseOverview.noEvidenceDataAvailable')}
              </div>
            )}
          </TabsContent>

          <TabsContent value="location" className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            {locationContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                {t('web.caseOverview.noLocationDataAvailable')}
              </div>
            )}
          </TabsContent>

          <TabsContent value="backup" className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            {backupContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                {t('web.caseOverview.noBackupDataAvailable')}
              </div>
            )}
          </TabsContent>

          <TabsContent value="audit" className="xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            {auditContent ?? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/30 p-5 text-sm text-slate-300">
                {t('web.caseOverview.noAuditDataAvailable')}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </section>

      <section className="mt-5 grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 text-white md:grid-cols-3 xl:mt-0 xl:shrink-0 xl:gap-3 xl:rounded-xl xl:px-4 xl:py-2">
        <FooterItem
          icon={Shield}
          title={t('web.caseOverview.consentBasedRecovery')}
          text={t('web.caseOverview.allActionsRequirePriorUser')}
          green
        />
        <FooterItem
          icon={Lock}
          title={t('web.caseOverview.yourDataIsEncrypted')}
          text={t('web.caseOverview.endToEndEncryptedAnd')}
        />
        <FooterItem
          icon={ShieldCheck}
          title={t('web.caseOverview.evidenceIsImmutable')}
          text={t('web.caseOverview.auditTrailsCannotBeAltered')}
        />
      </section>
    </>
  );
}

function Panel({
  title,
  children,
  sample,
}: {
  title: string;
  children: React.ReactNode;
  sample?: boolean;
}) {
  const {tx} = useI18n();
  return (
    <div className="col-span-12 rounded-xl border border-slate-800 bg-slate-950/30 p-5 lg:col-span-3 xl:p-3">
      <h3 className="mb-5 flex items-center justify-between text-lg font-bold xl:mb-2 xl:text-sm">
        {title}
        {sample ? (
          <span className="rounded bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
            {tx('Sample data')}
          </span>
        ) : null}
      </h3>
      <div className="space-y-4 text-sm xl:space-y-1.5 xl:text-xs">{children}</div>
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
      className="h-12 w-full justify-between border-slate-800 bg-slate-900/60 hover:bg-slate-800 xl:h-9 xl:text-xs"
      onClick={onClick}>
      <span className="flex items-center gap-3">
        <Icon
          className={`h-5 w-5 ${muted ? 'text-slate-500' : 'text-cyan-300'}`}
        />
        {title}
      </span>
      <span className="truncate pl-2 text-xs text-slate-400 xl:hidden 2xl:inline">{note}</span>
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
    <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3 xl:p-1.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold xl:text-xs">{title}</p>
        <p className="truncate text-xs text-slate-400 xl:text-[11px]">{meta}</p>
      </div>
      <Button
        size="icon"
        variant="outline"
        className="border-slate-700 bg-transparent xl:h-7 xl:w-7"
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
    <div className="mb-4 flex items-center gap-3 xl:mb-1.5 xl:gap-2">
      <Users className="h-5 w-5 text-slate-300 xl:h-4 xl:w-4" />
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
    <div className="flex items-center gap-4 xl:gap-2">
      <Icon
        className={`h-8 w-8 xl:h-5 xl:w-5 ${green ? 'text-emerald-300' : 'text-slate-200'}`}
      />
      <div>
        <p className={`${green ? 'font-bold text-emerald-300' : 'font-bold'} xl:text-xs`}>
          {title}
        </p>
        <p className="text-sm text-slate-400 xl:hidden 2xl:block 2xl:text-xs">{text}</p>
      </div>
    </div>
  );
}

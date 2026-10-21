'use client';

import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  Bell,
  DatabaseBackup,
  FileText,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Phone,
  Radar,
  ShieldAlert,
  ShieldCheck,
  Signal,
  Smartphone,
  StopCircle,
  Users,
  X,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {lostModeApi} from '../services/lost-mode.api';
import {useI18n} from '@/components/i18n-provider';

export function LostModeMenu({
  recoveryCaseId,
  deviceName,
  open,
  onOpenChange,
  onActivated,
  onStopped,
}: {
  recoveryCaseId: string;
  deviceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onActivated?: () => void;
  onStopped?: () => void;
}) {
  const {t} = useI18n();
  const [loading, setLoading] = useState(false);
  const [lostModeStatus, setLostModeStatus] = useState<any>(null);

  const [aggressiveHeartbeat, setAggressiveHeartbeat] = useState(true);
  const [continuousLocation, setContinuousLocation] = useState(true);
  const [captureNetworkChanges, setCaptureNetworkChanges] = useState(true);
  const [simChangeDetection, setSimChangeDetection] = useState(true);
  const [tamperDetection, setTamperDetection] = useState(true);
  const [disableFactoryReset, setDisableFactoryReset] = useState(true);
  const [lockDevice, setLockDevice] = useState(true);
  const [preserveBackup, setPreserveBackup] = useState(true);
  const [evidenceTimelineEnabled, setEvidenceTimelineEnabled] = useState(true);
  const [notifyTrustedContacts, setNotifyTrustedContacts] = useState(true);
  const [generatePoliceCase, setGeneratePoliceCase] = useState(true);

  const [ownerMessage, setOwnerMessage] = useState(
    t('web.lostModeMenu.thisDeviceHasBeenReported'),
  );
  const [callbackNumber, setCallbackNumber] = useState('');
  const [heartbeatIntervalSeconds, setHeartbeatIntervalSeconds] = useState(30);
  const [locationIntervalSeconds, setLocationIntervalSeconds] = useState(30);

  const isActive = lostModeStatus?.lostMode?.status === 'ACTIVE';

  async function loadStatus() {
    if (!recoveryCaseId) {
      return;
    }

    try {
      const status = await lostModeApi.status(recoveryCaseId);
      setLostModeStatus(status);
    } catch {
      setLostModeStatus(null);
    }
  }

  useEffect(() => {
    if (open) {
      void loadStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recoveryCaseId]);

  if (!open) {
    return null;
  }

  async function activate() {
    setLoading(true);

    try {
      await lostModeApi.activate(recoveryCaseId, {
        aggressiveHeartbeat,
        continuousLocation,
        captureNetworkChanges,
        simChangeDetection,
        tamperDetection,
        disableFactoryReset,
        lockDevice,
        preserveBackup,
        evidenceTimelineEnabled,
        notifyTrustedContacts,
        generatePoliceCase,
        ownerMessage,
        callbackNumber,
        heartbeatIntervalSeconds,
        locationIntervalSeconds,
      });

      await loadStatus();
      onActivated?.();
    } finally {
      setLoading(false);
    }
  }

  async function stop() {
    setLoading(true);

    try {
      await lostModeApi.stop(
        recoveryCaseId,
        'Owner verified recovery and stopped Lost Mode.',
      );

      await loadStatus();
      onStopped?.();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 p-6 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-7xl flex-col overflow-hidden rounded-3xl border border-slate-800 bg-[#071426] text-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 p-6">
          <div>
            <p className="text-sm tracking-[0.3em] text-orange-300">
              {t('web.devices.lostMode')}
            </p>
            <h2 className="mt-1 text-3xl font-black">{deviceName}</h2>
            <p className="text-slate-400">
              {t('web.lostModeMenu.escalatedTheftRecoveryModeWith')}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Badge
              className={
                isActive
                  ? 'bg-red-950 text-red-300'
                  : 'bg-slate-800 text-slate-300'
              }>
              {isActive ? t('web.activeRecoveryCase.lostModeActive') : t('web.lostModeMenu.notActive')}
            </Badge>

            <Button
              size="icon"
              variant="outline"
              className="border-slate-700 bg-slate-900"
              onClick={() => onOpenChange(false)}>
              <X className="h-5 w-5" />
            </Button>
          </div>
        </header>

        <div className="grid flex-1 grid-cols-12 overflow-hidden">
          <main className="col-span-8 overflow-y-auto p-6">
            <div className="mb-5 rounded-2xl border border-orange-900/50 bg-orange-950/30 p-5">
              <div className="flex gap-3">
                <AlertTriangle className="h-6 w-6 text-orange-300" />
                <div>
                  <h3 className="font-bold text-orange-200">
                    {t('web.lostModeMenu.highSecurityRecoveryAction')}
                  </h3>
                  <p className="mt-1 text-sm text-orange-100/80">
                    {t('web.lostModeMenu.lostModeMarksTheDevice')}
                  </p>
                </div>
              </div>
            </div>

            <section className="grid grid-cols-2 gap-4">
              <ToggleCard
                icon={Radar}
                title={t('web.lostModeMenu.aggressiveHeartbeat')}
                text={t('web.lostModeMenu.requestFrequentAgentHeartbeatReports')}
                checked={aggressiveHeartbeat}
                onChange={setAggressiveHeartbeat}
              />

              <ToggleCard
                icon={MapPin}
                title={t('web.lostModeMenu.continuousLocationUpdates')}
                text={t('web.lostModeMenu.requestRegularLocationUploadsFrom')}
                checked={continuousLocation}
                onChange={setContinuousLocation}
              />

              <ToggleCard
                icon={Signal}
                title={t('web.lostModeMenu.captureNetworkIpChanges')}
                text={t('web.lostModeMenu.logNetworkCarrierIpAnd')}
                checked={captureNetworkChanges}
                onChange={setCaptureNetworkChanges}
              />

              <ToggleCard
                icon={Smartphone}
                title={t('web.lostModeMenu.simChangeDetection')}
                text={t('web.lostModeMenu.recordSimCarrierChangesReported')}
                checked={simChangeDetection}
                onChange={setSimChangeDetection}
              />

              <ToggleCard
                icon={ShieldAlert}
                title={t('web.lostModeMenu.tamperDetection')}
                text={t('web.lostModeMenu.logRootJailbreakAgentRemoval')}
                checked={tamperDetection}
                onChange={setTamperDetection}
              />

              <ToggleCard
                icon={ShieldCheck}
                title={t('web.lostModeMenu.disableFactoryReset')}
                text={t('web.lockDeviceMenu.androidEnterpriseDeviceOwnerControl')}
                checked={disableFactoryReset}
                onChange={setDisableFactoryReset}
              />

              <ToggleCard
                icon={Lock}
                title={t('web.lostModeMenu.lockDeviceImmediately')}
                text={t('web.lostModeMenu.queueLockCommandAsPart')}
                checked={lockDevice}
                onChange={setLockDevice}
              />

              <ToggleCard
                icon={DatabaseBackup}
                title={t('web.lostModeMenu.preserveBackupSnapshot')}
                text={t('web.lostModeMenu.triggerEmergencyBackupPreservation')}
                checked={preserveBackup}
                onChange={setPreserveBackup}
              />

              <ToggleCard
                icon={FileText}
                title={t('web.lostModeMenu.enableEvidenceTimeline')}
                text={t('web.lostModeMenu.recordLostModeEventsFor')}
                checked={evidenceTimelineEnabled}
                onChange={setEvidenceTimelineEnabled}
              />

              <ToggleCard
                icon={Users}
                title={t('web.lostModeMenu.notifyTrustedContacts')}
                text={t('web.lostModeMenu.sendApprovedAlertsToTrusted')}
                checked={notifyTrustedContacts}
                onChange={setNotifyTrustedContacts}
              />

              <ToggleCard
                icon={Bell}
                title={t('web.lostModeMenu.generatePoliceCaseWorkflow')}
                text={t('web.lostModeMenu.prepareReportPackageAndOwnership')}
                checked={generatePoliceCase}
                onChange={setGeneratePoliceCase}
              />
            </section>

            <section className="mt-5 grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <MessageSquare className="h-4 w-4 text-cyan-300" />
                  {t('web.lostModeMenu.ownerRecoveryMessage')}
                </label>

                <textarea
                  title={t('web.lostModeMenu.ownerRecoveryMessage')}
                  placeholder={t('web.lostModeMenu.messageShownOnTheDevice')}
                  value={ownerMessage}
                  onChange={e => setOwnerMessage(e.target.value)}
                  className="min-h-28 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm outline-none placeholder:text-slate-500"
                />
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <Phone className="h-4 w-4 text-cyan-300" />
                  {t('web.lockDeviceMenu.callbackNumber')}
                </label>

                <input
                  title={t('web.lockDeviceMenu.callbackNumber')}
                  value={callbackNumber}
                  onChange={e => setCallbackNumber(e.target.value)}
                  placeholder="+1 555-123-4567"
                  className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none placeholder:text-slate-500"
                />

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-2 block text-sm font-semibold">
                      {t('web.lostModeMenu.heartbeatInterval')}
                    </label>
                    <input
                      title={t('web.lostModeMenu.heartbeatIntervalSeconds')}
                      type="number"
                      min={15}
                      max={3600}
                      value={heartbeatIntervalSeconds}
                      onChange={e =>
                        setHeartbeatIntervalSeconds(Number(e.target.value))
                      }
                      className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-semibold">
                      {t('web.lostModeMenu.locationInterval')}
                    </label>
                    <input
                      title={t('web.lostModeMenu.locationIntervalSeconds')}
                      type="number"
                      min={15}
                      max={3600}
                      value={locationIntervalSeconds}
                      onChange={e =>
                        setLocationIntervalSeconds(Number(e.target.value))
                      }
                      className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none"
                    />
                  </div>
                </div>
              </div>
            </section>
          </main>

          <aside className="col-span-4 overflow-y-auto border-l border-slate-800 p-6">
            <LostModeSummary
              isActive={isActive}
              aggressiveHeartbeat={aggressiveHeartbeat}
              continuousLocation={continuousLocation}
              lockDevice={lockDevice}
              preserveBackup={preserveBackup}
              evidenceTimelineEnabled={evidenceTimelineEnabled}
              notifyTrustedContacts={notifyTrustedContacts}
              generatePoliceCase={generatePoliceCase}
            />

            <div className="mt-5 space-y-3">
              <Button
                disabled={loading || isActive}
                onClick={() => void activate()}
                className="h-12 w-full bg-orange-500 text-slate-950 hover:bg-orange-400">
                {loading ? (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                ) : (
                  <ShieldAlert className="mr-2 h-5 w-5" />
                )}
                {t('web.lostModeMenu.activateLostMode')}
              </Button>

              <Button
                disabled={loading || !isActive}
                onClick={() => void stop()}
                variant="outline"
                className="h-12 w-full border-red-900 bg-red-950/40 text-red-300 hover:bg-red-950/60">
                <StopCircle className="mr-2 h-5 w-5" />
                {t('web.caseOverview.stopLostMode')}
              </Button>
            </div>

            <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="mb-4 text-lg font-bold">{t('web.lostModeMenu.workflowEnabled')}</h3>

              <WorkflowItem label={t('web.lostModeMenu.startRecoveryWorkflow')} enabled />
              <WorkflowItem
                label={t('web.lostModeMenu.enableEvidenceCapture')}
                enabled={evidenceTimelineEnabled}
              />
              <WorkflowItem
                label={t('web.lostModeMenu.enableLiveTracking')}
                enabled={continuousLocation}
              />
              <WorkflowItem
                label={t('web.lostModeMenu.triggerEmergencyBackup')}
                enabled={preserveBackup}
              />
              <WorkflowItem
                label={t('web.lostModeMenu.notifyTrustedContacts')}
                enabled={notifyTrustedContacts}
              />
              <WorkflowItem
                label={t('web.lostModeMenu.generatePoliceCase')}
                enabled={generatePoliceCase}
              />
            </div>

            <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="mb-4 text-lg font-bold">{t('web.lostModeMenu.recentCommands')}</h3>

              {lostModeStatus?.commands?.length ? (
                <div className="space-y-3">
                  {lostModeStatus.commands.map((cmd: any) => (
                    <div
                      key={cmd.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm">
                      <p className="font-semibold">{cmd.command}</p>
                      <p className="text-slate-400">{cmd.status}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  {t('web.lostModeMenu.noLostModeCommandsYet')}
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function ToggleCard({
  icon: Icon,
  title,
  text,
  checked,
  onChange,
}: {
  icon: React.ElementType;
  title: string;
  text: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={[
        'rounded-2xl border p-4 text-left transition',
        checked
          ? 'border-orange-500/50 bg-orange-500/10'
          : 'border-slate-800 bg-slate-900/70',
      ].join(' ')}>
      <div className="flex items-start gap-3">
        <Icon
          className={
            checked ? 'h-5 w-5 text-orange-300' : 'h-5 w-5 text-slate-400'
          }
        />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="mt-1 text-sm text-slate-400">{text}</p>
        </div>
      </div>
    </button>
  );
}

function LostModeSummary({
  isActive,
  aggressiveHeartbeat,
  continuousLocation,
  lockDevice,
  preserveBackup,
  evidenceTimelineEnabled,
  notifyTrustedContacts,
  generatePoliceCase,
}: {
  isActive: boolean;
  aggressiveHeartbeat: boolean;
  continuousLocation: boolean;
  lockDevice: boolean;
  preserveBackup: boolean;
  evidenceTimelineEnabled: boolean;
  notifyTrustedContacts: boolean;
  generatePoliceCase: boolean;
}) {
  const {t} = useI18n();
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <h3 className="text-lg font-bold">{t('web.lostModeMenu.lostModeSummary')}</h3>

      <div className="mt-4 space-y-3 text-sm">
        <Summary label={t('web.advanced.status')} value={isActive ? 'Active' : 'Not active'} />
        <Summary
          label={t('web.lostModeMenu.aggressiveHeartbeat')}
          value={aggressiveHeartbeat ? 'Enabled' : 'Disabled'}
        />
        <Summary
          label={t('web.lostModeMenu.liveLocation')}
          value={continuousLocation ? 'Enabled' : 'Disabled'}
        />
        <Summary
          label={t('web.lostModeMenu.deviceLock')}
          value={lockDevice ? 'Enabled' : 'Disabled'}
        />
        <Summary
          label={t('web.lostModeMenu.backupPreservation')}
          value={preserveBackup ? 'Enabled' : 'Disabled'}
        />
        <Summary
          label={t('web.lostModeMenu.evidenceTimeline')}
          value={evidenceTimelineEnabled ? 'Enabled' : 'Disabled'}
        />
        <Summary
          label={t('web.lostModeMenu.trustedContacts')}
          value={notifyTrustedContacts ? 'Notify' : 'Skip'}
        />
        <Summary
          label={t('web.lostModeMenu.policeCaseWorkflow')}
          value={generatePoliceCase ? 'Enabled' : 'Disabled'}
        />
      </div>

      <Badge className="mt-5 bg-red-950 text-red-300">
        {t('web.lostModeMenu.highSecurityAuditedAction')}
      </Badge>
    </div>
  );
}

function Summary({label, value}: {label: string; value: string}) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-400">{label}</span>
      <span className="text-right text-slate-100">{value}</span>
    </div>
  );
}

function WorkflowItem({label, enabled}: {label: string; enabled: boolean}) {
  const {t} = useI18n();
  return (
    <div className="mb-3 flex items-center justify-between gap-4 text-sm">
      <span className={enabled ? 'text-slate-100' : 'text-slate-500'}>
        {label}
      </span>
      <Badge
        className={
          enabled
            ? 'bg-emerald-950 text-emerald-300'
            : 'bg-slate-800 text-slate-400'
        }>
        {enabled ? t('web.backendControls.enabled') : t('web.activity.off')}
      </Badge>
    </div>
  );
}

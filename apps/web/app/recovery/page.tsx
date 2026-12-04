'use client';

import {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Smartphone} from 'lucide-react';
import {useRouter} from 'next/navigation';
import {toast} from 'sonner';
import {AppShell} from '@/components/app-shell';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {RecoveryStats} from '@/features/recovery/components/RecoveryStats';
import {ReportMissingModal} from '@/features/recovery/components/ReportMissingModal';
import {apiGet, subscribeCaseLive} from '@/lib/recovery-api';
import {useRecovery} from '@/features/recovery/hooks/useRecovery';
import {subscribeModuleSync, emitModuleSync} from '@/lib/module-sync-bus';
import {recoveryApi} from '@/features/recovery/services/recovery.api';
import {deviceApi} from '@/features/devices/services/device.api';
import {describeCommandError, sendDeviceCommand} from '@/features/protection/device-command';
import {liveRequest} from '@/lib/live-api-client';
import {Textarea} from '@/components/ui/textarea';
import {downloadPoliceReport as openPoliceReport} from '@/lib/police-report-api';
import CaseOverview from './components/CaseOverview';
import {StolenDeviceResponseCenter, preserveEvidence} from './components/StolenDeviceResponseCenter';
import RecoveryTopSection from './components/RecoveryTopSection';
import {EvidenceTimeline} from './[caseId]/_components/evidence-timeline';
import {LocationTimeline} from './[caseId]/_components/location-timeline';
import {BackupRestore} from './[caseId]/_components/backup-restore';
import {AuditDashboard} from './[caseId]/_components/audit-dashboard';
import {useI18n} from '@/components/i18n-provider';

export default function RecoveryPage() {
  const {t} = useI18n();
  const router = useRouter();
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [tabEvidence, setTabEvidence] = useState<any[]>([]);
  const [tabLocations, setTabLocations] = useState<any[]>([]);
  const [tabBackups, setTabBackups] = useState<any[]>([]);
  const [tabAudit, setTabAudit] = useState<any[]>([]);
  const [confirmStopLostModeOpen, setConfirmStopLostModeOpen] = useState(false);
  const [lostModeOpen, setLostModeOpen] = useState(false);
  const [lostModeMessage, setLostModeMessage] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [responseOpen, setResponseOpen] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const {
    activeCase,
    devices,
    backups,
    trustedContacts,
    stats,
    refresh,
    reportMissing,
    downloadBackup,
    downloadEvidenceZip,
    notifyTrustedContacts,
  } = useRecovery();

  async function loadLegacyTabs(caseId: string) {
    const [evidenceRows, locationRows, backupRows, auditRows] =
      await Promise.all([
        apiGet<any[]>(`/recovery/cases/${caseId}/evidence`),
        apiGet<any[]>(`/recovery/cases/${caseId}/locations`),
        apiGet<any[]>(`/recovery/cases/${caseId}/backups`),
        apiGet<any[]>(`/recovery/cases/${caseId}/audit`),
      ]);

    setTabEvidence(evidenceRows);
    setTabLocations(locationRows);
    setTabBackups(backupRows);
    setTabAudit(auditRows);
  }

  useEffect(() => {
    const caseId = activeCase?.id;
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }

    if (!caseId) {
      setTabEvidence([]);
      setTabLocations([]);
      setTabBackups([]);
      setTabAudit([]);
      return;
    }

    void loadLegacyTabs(caseId).catch(error => {
      toast.error(
        `Failed to load tab data: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    });

    const close = subscribeCaseLive(caseId, () => {
      if (refreshTimerRef.current) {
        return;
      }

      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        void Promise.all([loadLegacyTabs(caseId), refresh()]).catch(error => {
          toast.error(
            `Live refresh failed: ${
              error instanceof Error ? error.message : 'Unknown error'
            }`,
          );
        });
      }, 500);
    });

    return () => {
      close();
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [activeCase?.id, refresh]);

  useEffect(() => {
    const close = subscribeModuleSync(event => {
      if (
        !['recovery', 'files', 'sharing', 'access-policy'].includes(event.topic)
      ) {
        return;
      }

      if (refreshTimerRef.current) {
        return;
      }

      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        const caseId = activeCase?.id;

        if (caseId) {
          void Promise.all([loadLegacyTabs(caseId), refresh()]).catch(error => {
            toast.error(
              `Live refresh failed: ${
                error instanceof Error ? error.message : 'Unknown error'
              }`,
            );
          });
          return;
        }

        void refresh().catch(error => {
          toast.error(
            `Live refresh failed: ${
              error instanceof Error ? error.message : 'Unknown error'
            }`,
          );
        });
      }, 350);
    });

    return () => {
      close();
    };
  }, [activeCase?.id, refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const caseId = activeCase?.id;
      if (caseId) {
        void Promise.all([loadLegacyTabs(caseId), refresh()]).catch(() => {
          // Keep periodic sync silent; user-facing errors are shown on explicit actions.
        });
        return;
      }

      void refresh().catch(() => {
        // Keep periodic sync silent; user-facing errors are shown on explicit actions.
      });
    }, 30000);

    return () => {
      window.clearInterval(timer);
    };
  }, [activeCase?.id, refresh]);

  async function onReportMissing(payload: any) {
    try {
      const created = await reportMissing(payload);
      toast.success(t('web.recovery.recoveryCaseSubmitted'));

      if ((created as any)?.id) {
        router.push(`/recovery/${(created as any).id}`);
      }
    } catch (error) {
      toast.error(
        `Failed to submit case: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onNotifyContacts() {
    if (!activeCase) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      const result = await notifyTrustedContacts(activeCase.id);
      const sent = Number((result as any)?.notifications?.length ?? 0);
      toast.success(
        sent > 0
          ? `Notified ${sent} trusted contact(s)`
          : t('web.recovery.notificationRequestSent'),
      );
    } catch (error) {
      toast.error(
        `Failed to notify contacts: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onDownloadBackup(backupId: string) {
    try {
      await downloadBackup(backupId);
      toast.success(t('web.recovery.backupDownloadLinkOpened'));
    } catch (error) {
      toast.error(
        `Backup download failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onDownloadPoliceReport() {
    if (!activeCase) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      const caseId = activeCase.caseId ?? activeCase.id;
      await openPoliceReport(caseId);
      toast.success(t('web.recovery.policeReportOpened'));
    } catch (error) {
      toast.error(
        `Police report failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onDownloadEvidenceZip() {
    if (!activeCase) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      await downloadEvidenceZip(activeCase.id);
      toast.success(t('web.recovery.evidencePackageOpened'));
    } catch (error) {
      toast.error(
        `Evidence export failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onRefreshLocation() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    setBusyAction('locate');
    try {
      let asked = false;
      if (activeCase.deviceId) {
        try {
          await sendDeviceCommand(activeCase.deviceId, 'LOCATE_DEVICE', 'Location requested from the Recovery Center');
          asked = true;
        } catch (error) {
          toast.error(describeCommandError(error)); // still reload the last known position below
        }
      }
      await loadLegacyTabs(activeCase.id);
      await refresh();
      emitModuleSync({
        topic: 'recovery',
        action: 'location-refreshed',
        source: 'recovery-page',
        payload: {caseId: activeCase.id},
      });
      toast.success(asked ? 'Location requested. The map updates when the device reports its position.' : t('web.recovery.latestLocationSynced'));
    } catch (error) {
      toast.error(`Location refresh failed: ${describeCommandError(error)}`);
    } finally {
      setBusyAction('');
    }
  }

  async function onEditCase() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    router.push(`/recovery/${activeCase.id}`);
  }

  async function onLockDevice() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    setBusyAction('lock');
    try {
      await sendDeviceCommand(activeCase.deviceId, 'REMOTE_LOCK', 'Lock requested from the Recovery Center');
      emitModuleSync({
        topic: 'recovery',
        action: 'device-lock-commanded',
        source: 'recovery-page',
        payload: {caseId: activeCase.id, deviceId: activeCase.deviceId},
      });
      toast.success(t('web.recovery.lockCommandQueued'));
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setBusyAction('');
    }
  }

  async function onPlaySound() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    try {
      await deviceApi.command(activeCase.deviceId, {
        commandType: 'PLAY_SOUND',
        payload: {durationSeconds: 30},
      });

      emitModuleSync({
        topic: 'recovery',
        action: 'play-sound-commanded',
        source: 'recovery-page',
        payload: {caseId: activeCase.id, deviceId: activeCase.deviceId},
      });
      toast.success(t('web.recovery.soundAlertCommandQueued'));
    } catch (error) {
      toast.error(
        `Sound command failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onStopLostMode() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    setConfirmStopLostModeOpen(true);
  }

  async function confirmStopLostMode() {
    if (!activeCase?.id) {
      setConfirmStopLostModeOpen(false);
      return;
    }

    try {
      setBusyAction('stop');
      await recoveryApi.stopLostMode(activeCase.id, {
        reason: 'Stopped from recovery dashboard',
      });
      await refresh();
      toast.success('Lost Mode stop queued. The device remains in Lost Mode until it confirms the stop.');
    } catch (error) {
      toast.error(`Stop lost mode failed: ${describeCommandError(error)}`);
    } finally {
      setBusyAction('');
      setConfirmStopLostModeOpen(false);
    }
  }

  async function onEnableLostMode() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    setLostModeMessage('');
    setLostModeOpen(true);
  }

  // The same call the case workspace uses; the server asks for recent two-step verification and the global prompt handles it.
  async function confirmEnableLostMode() {
    if (!activeCase?.id) {
      setLostModeOpen(false);
      return;
    }

    setBusyAction('lost');
    try {
      const message = lostModeMessage.trim();
      await recoveryApi.activateLostMode(activeCase.id, message ? {ownerMessage: message} : {});
      await refresh();
      toast.success('Lost Mode queued. It becomes active after the Android Device Owner app confirms it.');
      setLostModeOpen(false);
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setBusyAction('');
    }
  }

  // Seals the cloud-side evidence (PATPS evidence snapshot). The server asks for recent two-step verification; the global prompt handles it.
  async function onPreserveEvidence() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    setBusyAction('preserve');
    try {
      const result = await preserveEvidence(activeCase.deviceId);
      toast.success(`Evidence preserved and sealed (sha256 ${result.sha256.slice(0, 12)}…).`);
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setBusyAction('');
    }
  }

  // Reads the server's current verified view of the device; it does not claim the device was contacted.
  async function onSyncSecurityStatus() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    setBusyAction('sync');
    try {
      const status = await liveRequest<{protectionStatus: string; lastVerifiedAt: string | null; online: boolean}>(`/devices/${encodeURIComponent(activeCase.deviceId)}/protection`);
      await refresh();
      const label = status.protectionStatus === 'verified' ? 'Verified' : status.protectionStatus === 'last_verified_offline' ? 'Last verified, now offline' : 'Unverified';
      toast.success(`Security status: ${label}${status.lastVerifiedAt ? ` (last verified ${new Date(status.lastVerifiedAt).toLocaleString()})` : ''}.`);
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setBusyAction('');
    }
  }

  async function onManageContacts() {
    router.push('/sharing');
    emitModuleSync({
      topic: 'recovery',
      action: 'manage-contacts-opened',
      source: 'recovery-page',
      payload: {caseId: activeCase?.id ?? null},
    });
  }

  async function onEvidenceRefresh() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      await loadLegacyTabs(activeCase.id);
      emitModuleSync({
        topic: 'recovery',
        action: 'evidence-refreshed',
        source: 'recovery-page',
        payload: {caseId: activeCase.id},
      });
      toast.success(t('web.recovery.evidenceTimelineRefreshed'));
    } catch (error) {
      toast.error(
        `Evidence refresh failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onEvidenceExport(
    format: 'json' | 'pdf' | 'xlsx' | 'csv' | 'zip',
  ) {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    emitModuleSync({
      topic: 'recovery',
      action: 'evidence-exported',
      source: 'recovery-page',
      payload: {caseId: activeCase.id, count: tabEvidence.length, format},
    });
    toast.success(`Evidence ${format.toUpperCase()} export started`);
  }

  async function onLocationTimelineLiveTracking() {
    await onRefreshLocation();
  }

  async function onCreateBackupNow() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    setBusyAction('backup');
    try {
      await sendDeviceCommand(activeCase.deviceId, 'BACKUP_DEVICE', 'Backup requested from the Recovery Center');
      emitModuleSync({
        topic: 'recovery',
        action: 'backup-requested',
        source: 'recovery-page',
        payload: {caseId: activeCase.id, deviceId: activeCase.deviceId},
      });
      toast.success(t('web.recovery.backupCommandQueued'));
    } catch (error) {
      toast.error(describeCommandError(error));
    } finally {
      setBusyAction('');
    }
  }

  async function onRestoreLatestBackup() {
    if (!activeCase?.deviceId) {
      toast.error(t('web.recovery.noActiveCaseDeviceAvailable'));
      return;
    }

    const latestBackup = backups[0];
    if (!latestBackup?.id) {
      toast.error(t('web.recovery.noBackupAvailableToRestore'));
      return;
    }

    try {
      await recoveryApi.startRestore({
        backupId: latestBackup.id,
        sourceDeviceId: activeCase.deviceId,
        targetDeviceId: activeCase.deviceId,
      });
      await refresh();
      toast.success(t('web.recovery.restoreJobStarted'));
    } catch (error) {
      toast.error(
        `Restore failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  function onExportBackupReport() {
    const report = {
      exportedAt: new Date().toISOString(),
      caseId: activeCase?.id ?? null,
      backups: tabBackups,
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `backup-report-${activeCase?.id ?? 'case'}.json`;
    anchor.click();
    URL.revokeObjectURL(url);

    emitModuleSync({
      topic: 'recovery',
      action: 'backup-report-exported',
      source: 'recovery-page',
      payload: {caseId: activeCase?.id ?? null},
    });
    toast.success(t('web.recovery.backupReportExported'));
  }

  async function onAuditRefresh() {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      await Promise.all([loadLegacyTabs(activeCase.id), refresh()]);
      emitModuleSync({
        topic: 'recovery',
        action: 'audit-refreshed',
        source: 'recovery-page',
        payload: {caseId: activeCase.id},
      });
      toast.success(t('web.recovery.auditRefreshed'));
    } catch (error) {
      toast.error(
        `Audit refresh failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async function onWorkflowAction(
    action: 'markRecovered' | 'stopLostMode' | 'refreshWorkflow',
  ) {
    if (!activeCase?.id) {
      toast.error(t('web.recovery.noActiveRecoveryCase'));
      return;
    }

    try {
      if (action === 'refreshWorkflow') {
        await Promise.all([loadLegacyTabs(activeCase.id), refresh()]);
        toast.success(t('web.recovery.workflowStateRefreshed'));
        return;
      }

      if (action === 'stopLostMode') {
        await onStopLostMode();
        return;
      }

      await recoveryApi.markRecovered(activeCase.id);
      await refresh();
      toast.success(t('web.recovery.caseMarkedAsRecovered'));
    } catch (error) {
      toast.error(
        `Workflow action failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  return (
    <AppShell
      backgroundClassName="bg-[#071022] text-white"
      contentClassName="mx-auto max-w-[1500px] px-8 py-6 xl:h-screen xl:max-w-none xl:overflow-hidden xl:px-6 xl:py-3">
      <div className="flex flex-col gap-6 xl:h-full xl:min-h-0 xl:gap-2.5">
        <header className="flex flex-col gap-5 xl:shrink-0 xl:flex-row xl:items-center xl:justify-between xl:gap-3">
          <div>
            <p className="mb-2 tracking-[0.35em] text-cyan-300 xl:mb-0 xl:text-[11px]">
              {t('web.recovery.lostStolenRecovery')}
            </p>
            <h1 className="text-5xl font-black tracking-tight xl:text-2xl">
              {t('web.recovery.recoveryCenter')}
            </h1>
            <p className="mt-2 max-w-3xl text-slate-300 xl:mt-0 xl:hidden xl:text-xs 2xl:block">
              {t('web.recovery.toolsToHelpYouRecover')}
            </p>
          </div>

          <div className="flex gap-3">
            <Button
              variant="outline"
              className="border-slate-700 bg-slate-950/50 xl:h-8 xl:text-xs"
              onClick={() => router.push('/devices')}>
              <Smartphone className="mr-2 h-4 w-4" />
              {t('nav.devices')}
            </Button>

            <Button
              className="bg-cyan-400 text-slate-950 hover:bg-cyan-300 xl:h-8 xl:text-xs"
              onClick={() => setReportModalOpen(true)}>
              <AlertTriangle className="mr-2 h-4 w-4" />
              {t('web.recovery.reportMissingStolen')}
            </Button>
          </div>
        </header>

        <RecoveryStats stats={stats} />

        <RecoveryTopSection
          activeCase={activeCase}
          locations={tabLocations}
          onViewCaseDetails={() => {
            if (!activeCase?.id) {
              toast.error(t('web.recovery.noActiveRecoveryCase'));
              return;
            }

            router.push(`/recovery/${activeCase.id}`);
          }}
          onRefreshLocation={() => void onRefreshLocation()}
          onWorkflowAction={action => {
            void onWorkflowAction(action);
          }}
        />

        <CaseOverview
          activeCase={activeCase}
          backups={backups}
          trustedContacts={trustedContacts}
          onNotifyContacts={onNotifyContacts}
          onDownloadBackup={onDownloadBackup}
          onDownloadPoliceReport={onDownloadPoliceReport}
          onDownloadEvidenceZip={onDownloadEvidenceZip}
          onViewDevice={() => router.push('/devices')}
          onEditCase={() => void onEditCase()}
          onLockDevice={() => void onLockDevice()}
          onRefreshLocation={() => void onRefreshLocation()}
          onStopLostMode={() => void onStopLostMode()}
          onEnableLostMode={() => void onEnableLostMode()}
          onBackupNow={() => void onCreateBackupNow()}
          onPreserveEvidence={() => void onPreserveEvidence()}
          onSyncSecurityStatus={() => void onSyncSecurityStatus()}
          onRevokeAccess={() => setResponseOpen(true)}
          onOpenResponseCenter={() => setResponseOpen(true)}
          onMarkRecovered={() => void onWorkflowAction('markRecovered')}
          busyAction={busyAction}
          onManageContacts={() => void onManageContacts()}
          onOpenCaseWorkspace={() => {
            if (!activeCase?.id) {
              toast.error(t('web.recovery.noActiveRecoveryCase'));
              return;
            }

            router.push(`/recovery/${activeCase.id}`);
          }}
          evidenceContent={
            <EvidenceTimeline
              evidence={tabEvidence}
              caseId={activeCase?.id}
              onRefresh={() => {
                void onEvidenceRefresh();
              }}
              onExport={format => {
                void onEvidenceExport(format);
              }}
            />
          }
          locationContent={
            <LocationTimeline
              locations={tabLocations}
              onLiveTracking={() => {
                void onLocationTimelineLiveTracking();
              }}
            />
          }
          backupContent={
            <BackupRestore
              backups={tabBackups}
              onCreateBackup={() => {
                void onCreateBackupNow();
              }}
              onRestoreToDevice={() => {
                void onRestoreLatestBackup();
              }}
              onExportReport={onExportBackupReport}
            />
          }
          auditContent={
            <AuditDashboard
              audit={tabAudit}
              onRefresh={() => {
                void onAuditRefresh();
              }}
            />
          }
        />

        <ReportMissingModal
          open={reportModalOpen}
          onOpenChange={setReportModalOpen}
          devices={devices}
          onSubmit={onReportMissing}
        />

        <StolenDeviceResponseCenter deviceId={activeCase?.deviceId} open={responseOpen} onClose={() => setResponseOpen(false)} />

        <Dialog open={lostModeOpen} onOpenChange={setLostModeOpen}>
          <DialogContent className="max-w-md rounded-2xl border border-slate-700 bg-slate-950 text-white" aria-describedby="lost-mode-description">
            <DialogHeader>
              <DialogTitle>Enable Lost Mode</DialogTitle>
            </DialogHeader>
            <p id="lost-mode-description" className="mt-2 text-sm text-slate-300">
              Queues the recovery screen for the managed Android app. The target must be enrolled as Android Device Owner, online, and running iSaveCloud to receive the command. The device is not in Lost Mode until it confirms activation. Live location, backup, contact alerts, SIM/tamper monitoring, and factory reset prevention are not enabled by this command.
            </p>
            <label className="mt-3 block text-xs text-slate-400" htmlFor="lost-mode-message">Message shown on the device (optional)</label>
            <Textarea id="lost-mode-message" value={lostModeMessage} maxLength={200} onChange={event => setLostModeMessage(event.target.value)} placeholder="This phone is lost. Please call …" className="mt-1 border-slate-700 bg-slate-900 text-white" />
            <div className="mt-5 flex justify-end gap-3">
              <Button type="button" variant="outline" className="border-slate-700 bg-slate-900 text-white" onClick={() => setLostModeOpen(false)}>
                {t('web.advanced.cancel')}
              </Button>
              <Button type="button" disabled={busyAction === 'lost'} className="bg-red-600 text-white hover:bg-red-500" onClick={() => void confirmEnableLostMode()}>
                {busyAction === 'lost' ? 'Enabling…' : 'Enable Lost Mode'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog
          open={confirmStopLostModeOpen}
          onOpenChange={setConfirmStopLostModeOpen}>
          <DialogContent className="max-w-md rounded-2xl border border-slate-700 bg-slate-950 text-white">
            <DialogHeader>
              <DialogTitle>{t('web.caseOverview.stopLostMode')}</DialogTitle>
            </DialogHeader>
            <p className="mt-2 text-sm text-slate-300">
              {t('web.recovery.stopLostModeForThis')}
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                className="border-slate-700 bg-slate-900 text-white"
                onClick={() => setConfirmStopLostModeOpen(false)}>
                {t('web.advanced.cancel')}
              </Button>
              <Button
                type="button"
                className="bg-cyan-400 text-slate-950 hover:bg-cyan-300"
                onClick={() => void confirmStopLostMode()}>
                {t('web.caseOverview.stopLostMode')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}

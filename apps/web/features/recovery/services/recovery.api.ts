import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
  getCurrentUserId,
  liveRequest,
} from '@/lib/live-api-client';
import {emitModuleSync} from '@/lib/module-sync-bus';

export const recoveryApi = {
  listCases: () => liveRequest<any[]>('/recovery/cases'),

  getCase: (caseId: string) => liveRequest<any>(`/recovery/cases/${caseId}`),

  reportMissing: async (payload: any) => {
    const created = await liveRequest<any>('/recovery/report', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    emitModuleSync({
      topic: 'recovery',
      action: 'case-reported',
      source: 'recovery-api',
      payload: {caseId: created?.id},
    });

    return created;
  },

  listBackups: (deviceId: string) =>
    liveRequest<any[]>(`/recovery/devices/${deviceId}/backups`),

  createBackupDownloadUrl: (backupId: string) =>
    liveRequest<{downloadUrl: string}>(
      `/recovery/backups/${backupId}/signed-download-url`,
      {
        method: 'POST',
      },
    ),

  startRestore: async (payload: any) => {
    const job = await liveRequest<any>('/recovery/restore/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    emitModuleSync({
      topic: 'recovery',
      action: 'restore-started',
      source: 'recovery-api',
      payload: {jobId: job?.id},
    });

    return job;
  },

  listRestoreJobs: () => liveRequest<any[]>('/recovery/restore/jobs'),

  listTrustedContacts: () => liveRequest<any[]>('/recovery/trusted-contacts'),

  listCaseLocations: (caseId: string) =>
    liveRequest<any[]>(`/recovery/cases/${caseId}/locations`),

  locationStreamUrl: () =>
    buildLiveEventStreamUrl('/devices/location/stream', {
      userId: getCurrentUserId(),
    }),

  activateLostMode: async (
    caseId: string,
    payload?: {ownerMessage?: string; callbackNumber?: string},
  ) => {
    const result = await liveRequest<any>(
      `/recovery/cases/${caseId}/lost-mode`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      },
    );

    emitModuleSync({
      topic: 'recovery',
      action: 'lost-mode-activated',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  stopLostMode: async (caseId: string, payload?: Record<string, unknown>) => {
    const result = await liveRequest<any>(
      `/recovery/cases/${caseId}/lost-mode/stop`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      },
    );

    emitModuleSync({
      topic: 'recovery',
      action: 'lost-mode-stopped',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  markRecovered: async (caseId: string) => {
    const result = await liveRequest<any>(
      `/recovery/cases/${caseId}/recovered`,
      {
        method: 'PATCH',
      },
    );

    emitModuleSync({
      topic: 'recovery',
      action: 'case-recovered',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  closeCase: async (caseId: string, payload?: Record<string, unknown>) => {
    const result = await liveRequest<any>(`/recovery/cases/${caseId}/close`, {
      method: 'PATCH',
      body: JSON.stringify(payload ?? {}),
    });

    emitModuleSync({
      topic: 'recovery',
      action: 'case-closed',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  generatePoliceReport: async (
    caseId: string,
    payload?: Record<string, unknown>,
  ) => {
    const result = await liveRequest<any>(
      `/recovery/cases/${caseId}/police-report`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      },
    );

    emitModuleSync({
      topic: 'recovery',
      action: 'police-report-generated',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  notifyTrustedContacts: async (caseId: string) => {
    const result = await liveRequest(
      `/recovery/cases/${caseId}/notify-trusted-contacts`,
      {
        method: 'POST',
      },
    );

    emitModuleSync({
      topic: 'recovery',
      action: 'contacts-notified',
      source: 'recovery-api',
      payload: {caseId},
    });

    return result;
  },

  auditDashboard: (caseId: string) =>
    liveRequest(`/recovery/cases/${caseId}/audit-dashboard`),

  policeReportPdfUrl: (caseId: string) =>
    buildLiveApiUrl(`/recovery-cases/${caseId}/police-report`),

  evidenceZipUrl: (caseId: string) =>
    buildLiveApiUrl(`/recovery/cases/${caseId}/evidence.zip`),
};

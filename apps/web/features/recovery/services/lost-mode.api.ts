import { liveRequest } from '@/lib/live-api-client';

export type LostModePayload = {
  aggressiveHeartbeat?: boolean;
  continuousLocation?: boolean;
  captureNetworkChanges?: boolean;
  simChangeDetection?: boolean;
  tamperDetection?: boolean;
  disableFactoryReset?: boolean;
  lockDevice?: boolean;
  preserveBackup?: boolean;
  evidenceTimelineEnabled?: boolean;
  notifyTrustedContacts?: boolean;
  generatePoliceCase?: boolean;
  ownerMessage?: string;
  callbackNumber?: string;
  heartbeatIntervalSeconds?: number;
  locationIntervalSeconds?: number;
};

export const lostModeApi = {
  activate: (recoveryCaseId: string, payload: LostModePayload) =>
    liveRequest(`/recovery/cases/${recoveryCaseId}/lost-mode`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  stop: (recoveryCaseId: string, reason?: string) =>
    liveRequest(`/recovery/cases/${recoveryCaseId}/lost-mode/stop`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  status: (recoveryCaseId: string) =>
    liveRequest(`/recovery/cases/${recoveryCaseId}/lost-mode`),
};

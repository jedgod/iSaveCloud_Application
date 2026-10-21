import {buildDeviceApiUrl, deviceRequest} from './device-api-client';

export type DeviceMoreTarget = {
  id: string;
  name: string;
};

export type OwnershipProofResponse = {
  proofCode: string;
};

export const deviceMoreApi = {
  lock: (id: string, payload = {}) =>
    deviceRequest(`/devices/${id}/lock`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  details: (id: string) => deviceRequest(`/devices/${id}/details`),
  rename: (id: string, name: string) =>
    deviceRequest(`/devices/${id}/rename`, {
      method: 'PATCH',
      body: JSON.stringify({name}),
    }),
  diagnostics: (id: string) => deviceRequest(`/devices/${id}/diagnostics`),
  securityStatus: (id: string) =>
    deviceRequest(`/devices/${id}/security-status`),
  activityLog: (id: string) => deviceRequest(`/devices/${id}/activity-log`),
  updateSettings: (id: string, payload: any) =>
    deviceRequest(`/devices/${id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  backupNow: (id: string, payload = {}) =>
    deviceRequest(`/devices/${id}/backup-now`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  transferBackup: (id: string, payload: any) =>
    deviceRequest(`/devices/${id}/transfer-backup`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  playSiren: (id: string, payload = {}) =>
    deviceRequest(`/devices/${id}/play-siren`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  securityScan: (id: string, scanMode = 'FULL') =>
    deviceRequest(`/devices/${id}/security-scan`, {
      method: 'POST',
      body: JSON.stringify({scanMode}),
    }),
  secureFreeze: (id: string, payload = {}) =>
    deviceRequest(`/devices/${id}/secure-freeze`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  wipe: (id: string, payload: any) =>
    deviceRequest(`/devices/${id}/wipe`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ownershipProof: (id: string) =>
    deviceRequest<OwnershipProofResponse>(`/devices/${id}/ownership-proof`, {
      method: 'POST',
    }),
  exportReportUrl: (id: string) =>
    buildDeviceApiUrl(`/devices/${id}/export-report`),
  remove: (id: string) =>
    deviceRequest(`/devices/${id}/remove`, {
      method: 'DELETE',
    }),
  deletePermanently: (id: string, verificationCode: string) =>
    deviceRequest(`/devices/${id}/delete-permanently`, {
      method: 'DELETE',
      body: JSON.stringify({verificationCode}),
    }),
};

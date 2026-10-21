import {buildDeviceEventStreamUrl, deviceRequest} from './device-api-client';

export const deviceApi = {
  list: () => deviceRequest<any[]>('/devices'),

  register: (payload: unknown) =>
    deviceRequest<any>('/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rename: (deviceId: string, name: string) =>
    deviceRequest<any>(`/devices/${deviceId}/rename`, {
      method: 'PATCH',
      body: JSON.stringify({name}),
    }),

  remove: (deviceId: string) =>
    deviceRequest<{success: boolean}>(`/devices/${deviceId}`, {
      method: 'DELETE',
    }),

  command: (deviceId: string, payload: any) =>
    deviceRequest<any>(`/devices/${deviceId}/commands`, {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        commandType: payload?.commandType || payload?.command,
      }),
    }),

  updateSettings: (deviceId: string, payload: unknown) =>
    deviceRequest<any>(`/devices/${deviceId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  commands: (deviceId: string) =>
    deviceRequest<any[]>(`/devices/${deviceId}/commands`),
  auditLogs: (deviceId: string) =>
    deviceRequest<any[]>(`/devices/${deviceId}/audit-logs`),
  heartbeats: (deviceId: string) =>
    deviceRequest<any[]>(`/devices/${deviceId}/heartbeats`),
  securityEvents: (deviceId: string) =>
    deviceRequest<any[]>(`/devices/${deviceId}/security-events`),
  storageEvents: (deviceId: string) =>
    deviceRequest<any[]>(`/devices/${deviceId}/storage-events`),

  latestLocations: (userId: string) =>
    deviceRequest<
      Array<{deviceId: string; lat: number; lng: number; updatedAt: string}>
    >(`/devices/location/latest?userId=${encodeURIComponent(userId)}`),

  locationStreamUrl: (userId: string) =>
    buildDeviceEventStreamUrl('/devices/location/stream', {userId}),
};

import {buildDeviceApiUrl, deviceRequest} from './device-api-client';

export type DeviceLocationPoint = {
  id: string;
  deviceId: string;
  lat: number;
  lng: number;
  address?: string;
  accuracy?: number;
  battery?: number;
  networkType?: string;
  recordedAt: string;
};

export const deviceLocationApi = {
  locate: (deviceId: string) =>
    deviceRequest<{
      command: unknown;
      lastLocation: DeviceLocationPoint | null;
      message: string;
    }>(`/devices/${deviceId}/locate`, {
      method: 'POST',
      body: JSON.stringify({
        accuracyMode: 'HIGH',
        reason: 'User requested device location refresh',
      }),
    }),

  lastKnown: (deviceId: string) =>
    deviceRequest<DeviceLocationPoint | null>(`/devices/${deviceId}/location`),

  timeline: (deviceId: string) =>
    deviceRequest<DeviceLocationPoint[]>(
      `/devices/${deviceId}/location/timeline`,
    ),

  exportUrl: (deviceId: string) =>
    buildDeviceApiUrl(`/devices/${deviceId}/location/export`),
};

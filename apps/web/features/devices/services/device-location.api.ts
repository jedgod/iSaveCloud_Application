import {buildDeviceApiUrl, deviceRequest} from './device-api-client';
import {sendDeviceCommand} from './device-command.api';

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
  // Asks for a fresh fix through the shared command route; what comes back is the request plus the last location we already hold, not a new fix.
  locate: async (deviceId: string): Promise<{
    command: unknown;
    lastLocation: DeviceLocationPoint | null;
    message: string;
  }> => {
    const command = await sendDeviceCommand(deviceId, 'LOCATE_DEVICE', 'User requested device location refresh');
    const lastLocation = await deviceRequest<DeviceLocationPoint | null>(`/devices/${deviceId}/location`).catch(() => null);
    return {command, lastLocation, message: 'Location requested. The map updates when the device reports its position.'};
  },

  lastKnown: (deviceId: string) =>
    deviceRequest<DeviceLocationPoint | null>(`/devices/${deviceId}/location`),

  timeline: (deviceId: string) =>
    deviceRequest<DeviceLocationPoint[]>(
      `/devices/${deviceId}/location/timeline`,
    ),

  exportUrl: (deviceId: string) =>
    buildDeviceApiUrl(`/devices/${deviceId}/location/export`),
};

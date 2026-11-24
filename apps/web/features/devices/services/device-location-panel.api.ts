import {deviceRequest} from './device-api-client';

export type LastKnownLocation = {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  status: string;
  markerColor: 'green' | 'blue' | 'orange' | 'purple' | 'red' | string;
  time: string;
  address: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  battery?: number;
  networkType?: string;
  recordedAt?: string;
  freshness?: 'recent' | 'stale' | 'unavailable';
};

export const deviceLocationPanelApi = {
  list: () =>
    deviceRequest<LastKnownLocation[]>('/devices/last-known-locations'),

  add: (payload: Partial<LastKnownLocation> & {deviceId: string}) =>
    deviceRequest<unknown>('/devices/locations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

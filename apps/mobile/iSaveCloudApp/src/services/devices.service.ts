import {apiRequest} from './api';
import {createIdempotencyKey} from './idempotency';
import type {DevicesResponse, MobileDevice} from '../types/devices.types';

type ApiDevice = Record<string, unknown>;

function mapDevice(device: ApiDevice): MobileDevice {
  const status = String(device.status || '').toUpperCase();
  const trust = String(device.trustStatus || '').toUpperCase();
  const osFamily = String(device.osFamily || device.platform || '');
  const capabilities = device.capabilityReport && typeof device.capabilityReport === 'object'
    ? device.capabilityReport as Record<string, unknown>
    : {};
  return {
    id: String(device.id),
    uniqueDeviceId: String(device.secureDeviceId || device.id),
    displayName: String(device.name || device.model || 'Registered device'),
    manufacturer: device.brand ? String(device.brand) : null,
    model: device.model ? String(device.model) : null,
    modelNumber: device.modelNumber ? String(device.modelNumber) : null,
    platform: /ios|iphone/i.test(osFamily) ? 'ios' : 'android',
    osVersion: device.osVersion ? String(device.osVersion) : null,
    connectionStatus: status === 'ONLINE' || status === 'ACTIVE' ? 'ONLINE' : status === 'OFFLINE' ? 'OFFLINE' : 'UNKNOWN',
    trustStatus: trust === 'VERIFIED' || trust === 'TRUSTED' ? 'VERIFIED' : 'PENDING_VERIFICATION',
    lastSeenAt: device.lastSyncAt ? String(device.lastSyncAt) : null,
    batteryLevel: null,
    networkType: null,
    imageUrl: device.deviceImageUrl ? String(device.deviceImageUrl) : null,
    isCurrentInstallation: Boolean((device.registrationMetadata as any)?.isCurrentInstallation),
    supportsRemoteLock: Boolean(device.remoteLockEnabled),
    supportsLostMode: /android/i.test(osFamily) && capabilities.canLostMode === true && capabilities.isDeviceOwner === true,
    supportsAlarm: true,
    supportsBackup: true,
  };
}

export async function listDevices(accessToken: string): Promise<DevicesResponse> {
  const raw = await apiRequest<ApiDevice[]>('/devices', {token: accessToken});
  const devices = raw.map(mapDevice);
  return {devices, counts: {total: devices.length, online: devices.filter(x => x.connectionStatus === 'ONLINE').length, offline: devices.filter(x => x.connectionStatus !== 'ONLINE').length}};
}

function command(accessToken: string, deviceId: string, commandType: string) {
  return apiRequest(`/devices/${encodeURIComponent(deviceId)}/commands`, {
    method: 'POST', token: accessToken, idempotencyKey: createIdempotencyKey(commandType),
    body: {commandType, reason: 'Requested from iSaveCloud mobile'},
  });
}
export const requestDeviceLocation = (token: string, id: string) => command(token, id, 'LOCATE_DEVICE');
export const requestRemoteLock = (token: string, id: string) => command(token, id, 'REMOTE_LOCK');
export const activateLostMode = (token: string, id: string) => command(token, id, 'LOST_MODE');
export const playDeviceAlarm = (token: string, id: string) => command(token, id, 'PLAY_ALARM');
export const requestDeviceBackup = (token: string, id: string) => command(token, id, 'BACKUP_DEVICE');

export const devicesFallback: DevicesResponse = {counts: {total: 0, online: 0, offline: 0}, devices: []};

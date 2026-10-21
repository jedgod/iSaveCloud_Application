import {apiRequest} from './api';
import type {RecoveryCenterData, RecoveryCaseStatus, RecoveryCaseSummary} from '../types/recovery-center.types';

type ApiCase = Record<string, any>;
type ApiDevice = Record<string, any>;
type ActiveResponse = {case: ApiCase | null; lastLocation: Record<string, any> | null};

function mapCase(item: ApiCase): RecoveryCaseSummary {
  const status = String(item.status || 'OPEN').toUpperCase();
  return {
    id: String(item.id),
    caseNumber: String(item.caseNumber || item.case_number || item.id),
    status: (['OPEN', 'INVESTIGATING', 'RECOVERED', 'CLOSED', 'SUSPENDED'].includes(status) ? status : 'OPEN') as RecoveryCaseStatus,
    deviceId: String(item.deviceId || item.device_id || ''),
    deviceName: String(item.deviceName || item.device?.name || 'Registered device'),
    updatedAt: String(item.updatedAt || item.updated_at || item.openedAt || new Date().toISOString()),
  };
}

export async function loadRecoveryCenter(accessToken: string): Promise<RecoveryCenterData> {
  const [devices, cases, active] = await Promise.all([
    apiRequest<ApiDevice[]>('/devices', {token: accessToken}),
    apiRequest<ApiCase[]>('/recovery/cases', {token: accessToken}).catch(() => []),
    apiRequest<ActiveResponse>('/mobile/recovery/active', {token: accessToken}).catch(() => ({case: null, lastLocation: null})),
  ]);
  const current = devices[0];
  const mappedCases = cases.map(mapCase);
  const activeCase = active.case ? mapCase(active.case) : mappedCases.find(item => ['OPEN', 'INVESTIGATING'].includes(item.status)) || null;
  const location = active.lastLocation;
  return {
    currentDevice: current
      ? {id: String(current.id), displayName: String(current.name || current.model || 'This mobile device'), isCurrentInstallation: true}
      : {id: 'unregistered', displayName: 'This mobile device', isCurrentInstallation: true},
    activeCase,
    liveLocation: {
      status: location ? 'AVAILABLE' : 'WAITING',
      location: location ? {
        latitude: Number(location.latitude), longitude: Number(location.longitude),
        accuracyMeters: location.accuracy == null ? null : Number(location.accuracy),
        address: location.address ? String(location.address) : null,
        recordedAt: String(location.updatedAt || location.recordedAt || new Date().toISOString()),
      } : null,
    },
    cases: mappedCases,
    unreadNotifications: 0,
  };
}

export function refreshCurrentLocation(accessToken: string, deviceId: string) {
  const query = deviceId && deviceId !== 'unregistered' ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  return apiRequest(`/mobile/recovery/active${query}`, {token: accessToken});
}

export const recoveryFallback: RecoveryCenterData = {
  currentDevice: {id: 'unregistered', displayName: 'This mobile device', isCurrentInstallation: true},
  activeCase: null,
  liveLocation: {status: 'WAITING', location: null},
  cases: [],
  unreadNotifications: 0,
};

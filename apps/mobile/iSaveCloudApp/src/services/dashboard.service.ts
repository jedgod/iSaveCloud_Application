import {apiRequest} from './api';
import type {DashboardData} from '../types/dashboard.types';

type DashboardApi = {
  recoveryScore: number;
  protectedDevices: number;
  trustedDevices: number;
  storage: {usedGb: number; totalGb: number};
  lastSync: string | null;
  alerts: Array<{id: string; title: string; createdAt: string}>;
  activity: Array<{id: string; title: string; createdAt: string}>;
};

function relativeTime(value: string | null): string {
  if (!value) return 'Not synced';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000));
  return minutes < 1 ? 'Now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} hr ago`;
}

export async function loadDashboard(accessToken: string): Promise<DashboardData> {
  const [raw, devices] = await Promise.all([
    apiRequest<DashboardApi>('/dashboard', {token: accessToken}),
    apiRequest<Array<Record<string, any>>>('/devices', {token: accessToken}).catch(() => []),
  ]);
  const score = Number(raw.recoveryScore || 0);
  const device = devices[0];
  return {
    ...dashboardFallback,
    syncedLabel: relativeTime(raw.lastSync),
    recoveryReadiness: {
      score,
      label: score >= 85 ? 'Excellent' : score >= 60 ? 'Good' : 'Needs attention',
      items: [
        {id: 'device', label: 'Device registered', complete: raw.protectedDevices > 0},
        {id: 'backup', label: 'Backup enabled', complete: raw.storage.usedGb > 0},
        {id: 'location', label: 'Location services enabled', complete: score >= 50},
        {id: 'trusted', label: 'Add trusted contact', complete: raw.trustedDevices > 0},
        {id: 'secret', label: 'Create recovery secret', complete: score >= 75},
      ],
    },
    summary: {
      ...dashboardFallback.summary,
      onlineDevices: raw.protectedDevices,
      totalDevices: raw.protectedDevices,
      storageUsedGb: raw.storage.usedGb,
      storageTotalGb: raw.storage.totalGb,
      securityScore: score,
      lastSyncLabel: relativeTime(raw.lastSync),
    },
    primaryDevice: device ? {
      id: String(device.id),
      name: String(device.name || device.model || 'Registered device'),
      model: String(device.model || device.modelNumber || 'Mobile device'),
      online: ['ONLINE', 'ACTIVE'].includes(String(device.status || '').toUpperCase()),
      network: 'Mobile',
      batteryLevel: 0,
      healthy: ['trusted', 'verified'].includes(String(device.trustStatus || '').toLowerCase()),
      lastSeenLabel: relativeTime(device.lastSyncAt ? String(device.lastSyncAt) : null),
    } : dashboardFallback.primaryDevice,
    securityAlerts: {
      count: raw.alerts.length,
      message: raw.alerts[0]?.title || 'Your account looks healthy.',
    },
    recentActivity: raw.activity.slice(0, 5).map((item, index) => ({
      id: item.id,
      type: index === 0 ? 'SIGN_IN' : 'DEVICE_REGISTERED',
      title: item.title,
      subtitle: 'iSaveCloud',
      timeLabel: new Date(item.createdAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
    })),
  };
}

export const dashboardFallback: DashboardData = {
  userName: 'Joseph', planName: 'Pro', syncedLabel: 'Not synced', unreadNotifications: 0,
  recoveryReadiness: {score: 0, label: 'Needs attention', items: [
    {id: 'device', label: 'Device registered', complete: false},
    {id: 'backup', label: 'Backup enabled', complete: false},
    {id: 'location', label: 'Location services enabled', complete: false},
    {id: 'trusted', label: 'Add trusted contact', complete: false},
    {id: 'secret', label: 'Create recovery secret', complete: false},
  ]},
  primaryDevice: {id: 'unregistered', name: 'No device registered', model: 'Register a device to begin', online: false, network: 'Offline', batteryLevel: 0, healthy: false, lastSeenLabel: 'Never'},
  summary: {onlineDevices: 0, totalDevices: 0, storageUsedGb: 0, storageTotalGb: 0, trustedContacts: 0, securityScore: 0, lastSyncLabel: 'Not synced'},
  securityAlerts: {count: 0, message: 'Your account looks healthy.'},
  recentActivity: [],
};

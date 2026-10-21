import {apiRequest} from '../../services/api';

export type DashboardAlert = {
  id: string;
  title: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  createdAt: string;
};

export type DashboardSummary = {
  recoveryScore: number;
  onboardingComplete: boolean;
  protectedDevices: number;
  trustedDevices: number;
  storage: {usedGb: number; totalGb: number};
  lastSync: string | null;
  alerts: DashboardAlert[];
  activity: DashboardAlert[];
};

export async function getDashboardSummary(token: string): Promise<DashboardSummary> {
  return apiRequest('/dashboard', {token});
}

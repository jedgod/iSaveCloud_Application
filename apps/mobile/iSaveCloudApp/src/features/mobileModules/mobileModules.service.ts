import {apiRequest} from '../../services/api';

export type FamilyMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  canRecover: boolean;
  createdAt?: string;
};

export type ActivityLogItem = {
  id: string;
  type: string;
  title: string;
  description: string;
  severity: 'info' | 'warning' | 'critical' | string;
  createdAt: string;
  /** For a Device Triggers result: the columns of the Triggered Actions table. */
  meta?: {kind?: string; type?: string; action?: string; purpose?: string; device?: string} | null;
};

export type MobileSettings = {
  biometric: boolean;
  lostModeAlerts: boolean;
  locationHeartbeat: boolean;
  trustedContactAlerts: boolean;
  evidenceAutoBackup: boolean;
  twoFactor: boolean;
};

export type SupportHome = {
  responseTime: string;
  priority: string;
  phone: string;
  email: string;
};

export async function getFamilyMembers(token: string): Promise<FamilyMember[]> {
  const data = await apiRequest<{members: FamilyMember[]}>('/mobile/family', {token});
  return data.members || [];
}

export async function inviteFamilyMember(
  token: string,
  payload: {name: string; email: string; role: string},
): Promise<FamilyMember> {
  const data = await apiRequest<{member: FamilyMember}>('/mobile/family/invite', {
    body: payload,
    method: 'POST',
    token,
  });
  return data.member;
}

export async function getActivityLog(token: string): Promise<ActivityLogItem[]> {
  const data = await apiRequest<{items: ActivityLogItem[]}>('/mobile/activity', {token});
  return data.items || [];
}

export async function getSettings(token: string): Promise<MobileSettings> {
  const data = await apiRequest<{settings: MobileSettings}>('/mobile/settings', {token});
  return data.settings;
}

export async function updateSettings(
  token: string,
  payload: MobileSettings,
): Promise<MobileSettings> {
  const data = await apiRequest<{settings: MobileSettings}>('/mobile/settings', {
    body: payload,
    method: 'PATCH',
    token,
  });
  return data.settings;
}

export async function getSupportHome(token: string): Promise<SupportHome> {
  return apiRequest<SupportHome>('/mobile/support', {token});
}

export async function createSupportTicket(
  token: string,
  payload: {subject: string; message: string; priority: string},
): Promise<void> {
  await apiRequest('/mobile/support/tickets', {
    body: payload,
    method: 'POST',
    token,
  });
}

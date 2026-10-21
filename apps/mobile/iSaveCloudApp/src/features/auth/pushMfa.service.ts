import {Notifications} from '../../notifications/expoNotifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import {Platform} from 'react-native';
import {apiRequest} from '../../services/api';
import {savePushDeviceId} from '../../security/pushDeviceRegistry';

export async function registerPushMfaDevice(token: string, trustedDeviceId: string): Promise<{pushDeviceId: string}> {
  if (!Device.isDevice) {
    throw new Error('Push approval requires a physical device.');
  }

  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Notification permission is required for push approval.');
  }

  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  const pushToken = await Notifications.getExpoPushTokenAsync(projectId ? {projectId} : undefined);

  const result = await apiRequest<{pushDeviceId: string}>('/auth/push-mfa/devices/register', {
    body: {trustedDeviceId, expoPushToken: pushToken.data, platform: Platform.OS},
    method: 'POST',
    token,
  });

  await savePushDeviceId(result.pushDeviceId);
  return result;
}

export type PushChallengeDetails = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'DENIED' | 'EXPIRED';
  requestingDeviceName: string | null;
  requestingIp: string | null;
  requestingCountry: string | null;
  expiresAt: string;
};

export async function getPushChallengeDetails(token: string, challengeId: string): Promise<PushChallengeDetails> {
  return apiRequest(`/auth/push-mfa/challenge/${challengeId}`, {token});
}

export async function approvePushMfa(token: string, challengeId: string, pushDeviceId: string): Promise<{approved: boolean}> {
  return apiRequest(`/auth/push-mfa/challenge/${challengeId}/approve`, {
    body: {pushDeviceId},
    method: 'POST',
    token,
  });
}

export async function denyPushMfa(token: string, challengeId: string): Promise<{denied: boolean}> {
  return apiRequest(`/auth/push-mfa/challenge/${challengeId}/deny`, {method: 'POST', token});
}


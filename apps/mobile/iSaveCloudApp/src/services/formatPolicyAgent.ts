import {Platform} from 'react-native';
import {deviceControl} from '../native/deviceControl';
import {enrolledKeyId, thisDeviceId} from '../security/deviceKey';
import {apiRequest} from './api';

export async function pollFormatPoliciesOnce(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const deviceId = await thisDeviceId();
  if (!deviceId || !(await enrolledKeyId(deviceId))) return;
  const capabilities = await deviceControl.capabilities();
  await apiRequest('/device-agent/policies/capabilities', {method: 'POST', body: {platform: 'android', deviceOwner: capabilities.isDeviceOwner === true}});
  if (!capabilities.isDeviceOwner) return;
  const {policies} = await apiRequest<{policies: Array<{id: string; requestId: string; action: 'apply' | 'remove'}>}>('/device-agent/policies/pending');
  for (const policy of policies) {
    const observed = await deviceControl.setFormatProtection(policy.action === 'apply');
    await apiRequest(`/device-agent/policies/${encodeURIComponent(policy.id)}/acknowledge`, {method: 'POST', body: {
      requestId: policy.requestId, timestamp: new Date().toISOString(), deviceOwner: observed.deviceOwner,
      restrictions: {factoryResetBlocked: observed.factoryResetBlocked, safeBootBlocked: observed.safeBootBlocked, addUserBlocked: observed.addUserBlocked},
    }});
  }
}

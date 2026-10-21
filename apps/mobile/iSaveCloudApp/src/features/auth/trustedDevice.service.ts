import {Platform} from 'react-native';
import {apiRequest} from '../../services/api';
import {getInstallationIdentity} from '../../security/deviceIdentity';

export type TrustedDevice = {
  id: string;
  device_id: string | null;
  public_name: string;
  platform: string;
  trust_level: 'STANDARD' | 'HIGH';
  approved_at: string | null;
  last_seen_at: string | null;
};

export async function listTrustedDevices(token: string): Promise<TrustedDevice[]> {
  return apiRequest('/auth/trusted-devices', {token});
}

/** Requires a session that recently completed step-up (see useStepUp). */
export async function registerThisDeviceAsTrusted(token: string, publicName: string): Promise<TrustedDevice> {
  const {installationId} = await getInstallationIdentity();

  return apiRequest('/auth/trusted-devices/register', {
    body: {installationId, publicName, platform: Platform.OS},
    method: 'POST',
    token,
  });
}

/** Requires a session that recently completed step-up. */
export async function revokeTrustedDevice(token: string, trustedDeviceId: string): Promise<void> {
  await apiRequest(`/auth/trusted-devices/${trustedDeviceId}`, {method: 'DELETE', token});
}

import * as SecureStore from 'expo-secure-store';

const KEY = 'isavecloud.pushDeviceId.v1';

export async function savePushDeviceId(pushDeviceId: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, pushDeviceId, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function getPushDeviceId(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY);
}

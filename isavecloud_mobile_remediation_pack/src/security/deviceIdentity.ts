import * as SecureStore from 'expo-secure-store'; import * as Crypto from 'expo-crypto';
const KEY='isavecloud.installation-id.v1';
export async function getInstallationIdentity(){let id=await SecureStore.getItemAsync(KEY);if(!id){id=Crypto.randomUUID();await SecureStore.setItemAsync(KEY,id,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY})}return {installationId:id}}

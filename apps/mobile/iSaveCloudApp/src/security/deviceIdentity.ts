import {Platform} from 'react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const KEY = 'isavecloud.installation-id.v1';

function isWebStorageAvailable() {
	return Platform.OS === 'web' && typeof window !== 'undefined';
}

export async function getInstallationIdentity() {
	let installationId: string | null = null;
	if (isWebStorageAvailable()) {
		installationId = window.localStorage.getItem(KEY);
	} else {
		installationId = await SecureStore.getItemAsync(KEY);
	}

	if (!installationId) {
		installationId = Crypto.randomUUID();
		if (isWebStorageAvailable()) {
			window.localStorage.setItem(KEY, installationId);
		} else {
			await SecureStore.setItemAsync(KEY, installationId, {
				keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
			});
		}
	}

	return {installationId};
}

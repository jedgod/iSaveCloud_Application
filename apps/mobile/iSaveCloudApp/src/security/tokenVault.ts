import {Platform} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type {AuthSession} from '../features/auth/types';

const KEY = 'isavecloud.session.v1';

function valid(v: unknown): v is AuthSession {
	if (!v || typeof v !== 'object') return false;
	const session = v as Partial<AuthSession>;
	return Boolean(session.accessToken && session.user?.email);
}

function isWebStorageAvailable() {
	return Platform.OS === 'web' && typeof window !== 'undefined';
}

// Expo web: tokens (especially the refresh token) are never written to localStorage, sessionStorage or IndexedDB,
// where any XSS could read them. The session lives in memory only, so a page reload recovers the session from the
// API's HttpOnly refresh cookie (see webSessionMode.ts / apps/api/src/middleware/cookie-session.js), never from page storage. Native platforms keep using the OS secure store.
let webMemorySession: string | null = null;

function purgeLegacyWebStorage() {
	try {
		window.localStorage.removeItem(KEY);
	} catch {}
}

async function readRaw() {
	if (isWebStorageAvailable()) {
		purgeLegacyWebStorage();
		return webMemorySession;
	}
	return SecureStore.getItemAsync(KEY);
}

async function writeRaw(value: string) {
	if (isWebStorageAvailable()) {
		purgeLegacyWebStorage();
		webMemorySession = value;
		return;
	}
	await SecureStore.setItemAsync(KEY, value, {
		keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
	});
}

async function deleteRaw() {
	if (isWebStorageAvailable()) {
		webMemorySession = null;
		purgeLegacyWebStorage();
		return;
	}
	await SecureStore.deleteItemAsync(KEY);
}

export const tokenVault = {
	async save(session: AuthSession) {
		await writeRaw(JSON.stringify(session));
	},
	async load() {
		const raw = await readRaw();
		if (!raw) return null;
		try {
			const session: unknown = JSON.parse(raw);
			if (valid(session)) return session;
		} catch {}
		await deleteRaw();
		return null;
	},
	async clear() {
		await deleteRaw();
	},
};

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

async function readRaw() {
	if (isWebStorageAvailable()) {
		return window.localStorage.getItem(KEY);
	}
	return SecureStore.getItemAsync(KEY);
}

async function writeRaw(value: string) {
	if (isWebStorageAvailable()) {
		window.localStorage.setItem(KEY, value);
		return;
	}
	await SecureStore.setItemAsync(KEY, value, {
		keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
	});
}

async function deleteRaw() {
	if (isWebStorageAvailable()) {
		window.localStorage.removeItem(KEY);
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

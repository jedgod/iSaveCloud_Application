import {AppState} from 'react-native';
import {getApiBase} from '../services/api';
import {cleanupOfflineQueue, processOfflineQueue} from './syncQueue';

type StartOptions = {
	getToken: () => Promise<string | null>;
	intervalMs?: number;
	maxJobsPerFlush?: number;
};

let stopCurrent: (() => void) | null = null;

async function isApiReachable(): Promise<boolean> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 5000);
	try {
		const response = await fetch(`${getApiBase()}/health`, {
			method: 'GET',
			cache: 'no-store',
			signal: controller.signal,
		});
		return response.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timeout);
	}
}

export function startOfflineSyncMonitor(options: StartOptions): () => void {
	stopOfflineSyncMonitor();

	const intervalMs = Math.max(15_000, Number(options.intervalMs || 30_000));
	const maxJobsPerFlush = Math.max(1, Number(options.maxJobsPerFlush || 25));
	let syncing = false;

	const flush = async () => {
		if (syncing) {
			return;
		}
		syncing = true;
		try {
			const token = String((await options.getToken()) || '').trim();
			if (!token) {
				return;
			}
			const reachable = await isApiReachable();
			if (!reachable) {
				return;
			}

			await processOfflineQueue({token, maxJobs: maxJobsPerFlush});
			await cleanupOfflineQueue();
		} finally {
			syncing = false;
		}
	};

	const timer = setInterval(() => {
		void flush();
	}, intervalMs);
	const appStateSub = AppState.addEventListener('change', state => {
		if (state === 'active') {
			void flush();
		}
	});

	void flush();

	stopCurrent = () => {
		clearInterval(timer);
		appStateSub.remove();
	};

	return stopCurrent;
}

export function stopOfflineSyncMonitor(): void {
	if (stopCurrent) {
		stopCurrent();
		stopCurrent = null;
	}
}


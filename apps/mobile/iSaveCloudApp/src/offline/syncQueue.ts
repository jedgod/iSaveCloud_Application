import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {getDb} from '../database/localDb';
import {apiRequest, getApiBase} from '../services/api';
import {createIdempotencyKey} from '../services/idempotency';
import {resolveConflict} from './conflictResolver';
import {tokenVault} from '../security/tokenVault';
import NativeCrypto from '../../modules/isavecloud-crypto/src';

export type OfflineJobKind = 'location-upload' | 'backup-chunk' | 'audit-event';

type OfflineJobRow = {
	id: string;
	kind: OfflineJobKind;
	payload_json: string;
	status: 'queued' | 'retrying' | 'failed';
	attempts: number;
	next_attempt_at: string;
	created_at: string;
	updated_at: string;
	owner_id: string | null;
};

type QueueOptions = {
	token?: string;
	userId?: string;
	maxJobs?: number;
};

const OFFLINE_DEVICE_ID_KEY = 'isavecloud.offline.deviceId';
const OFFLINE_QUEUE_KEY = 'isavecloud.offline.queue-key.v1';
const ENCRYPTED_PAYLOAD_PREFIX = 'ISCQ01:';
const MAX_ATTEMPTS = 8;
const MAX_QUEUE_LENGTH = 2000;
let queueKeyPromise: Promise<string> | null = null;

class InvalidQueuePayload extends Error {}

function nowIso(): string {
	return new Date().toISOString();
}

async function getQueueKey(): Promise<string> {
	if (!queueKeyPromise) {
		queueKeyPromise = (async () => {
			const stored = await SecureStore.getItemAsync(OFFLINE_QUEUE_KEY);
			if (stored) return stored;
			const key = globalThis.btoa(String.fromCharCode(...Crypto.getRandomBytes(32)));
			await SecureStore.setItemAsync(OFFLINE_QUEUE_KEY, key, {
				keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
			});
			return key;
		})().catch(error => {
			queueKeyPromise = null;
			throw error;
		});
	}
	return queueKeyPromise;
}

async function encryptPayload(payload: unknown): Promise<string> {
	const sealed = await NativeCrypto.encryptText(JSON.stringify(payload), await getQueueKey());
	return `${ENCRYPTED_PAYLOAD_PREFIX}${sealed}`;
}

async function decryptPayload(payload: string): Promise<unknown> {
	if (!payload.startsWith(ENCRYPTED_PAYLOAD_PREFIX)) throw new InvalidQueuePayload('Offline queue payload is not encrypted.');
	const json = await NativeCrypto.decryptText(payload.slice(ENCRYPTED_PAYLOAD_PREFIX.length), await getQueueKey());
	try { return JSON.parse(json); } catch { throw new InvalidQueuePayload('Offline queue payload is invalid.'); }
}

function nextAttemptIso(attempts: number): string {
	const seconds = Math.min(300, 2 ** Math.min(8, attempts) * 2);
	return new Date(Date.now() + seconds * 1000).toISOString();
}

async function markRetry(job: OfflineJobRow): Promise<void> {
	const database = await getDb();
	const attempts = job.attempts + 1;
	const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'retrying';
	await database.runAsync(
		`UPDATE offline_jobs
		 SET status = ?, attempts = ?, next_attempt_at = ?, updated_at = ?
		 WHERE id = ?`,
		status,
		attempts,
		nextAttemptIso(attempts),
		nowIso(),
		job.id,
	);
}

async function deleteJob(id: string): Promise<void> {
	const database = await getDb();
	await database.runAsync('DELETE FROM offline_jobs WHERE id = ?', id);
}

async function processLocationUpload(
	payload: Record<string, unknown>,
	token: string,
): Promise<void> {
	const fallbackDeviceId = await getOfflineDeviceId();
	const deviceId = String(payload.deviceId || fallbackDeviceId || '').trim();
	const latitude = Number(payload.latitude ?? payload.lat);
	const longitude = Number(payload.longitude ?? payload.lng);

	if (!deviceId || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
		throw new Error('Location upload is missing a valid device or coordinates.');
	}

	await apiRequest('/mobile/location/heartbeat', {
		method: 'POST',
		token,
		idempotencyKey: createIdempotencyKey(`offline-location:${deviceId}:${payload.capturedAt || nowIso()}`),
		body: {
			deviceId,
			latitude,
			longitude,
			accuracy: Number(payload.accuracy ?? 0) || undefined,
			capturedAt: payload.capturedAt,
			networkType: payload.networkType,
			battery: Number.isFinite(Number(payload.battery)) && payload.battery !== null && payload.battery !== '' ? Number(payload.battery) : undefined,
			source: 'OFFLINE_QUEUE',
		},
	});
}

async function processBackupChunk(
	payload: Record<string, unknown>,
	token: string,
): Promise<void> {
	const backupId = String(payload.backupId || '').trim();
	const fileUri = String(payload.fileUri || '').trim();
	const chunkIndex = Number(payload.chunkIndex);
	const totalChunks = Number(payload.totalChunks);
	const checksum = String(payload.checksum || '').trim().toLowerCase();
	if (!backupId || !fileUri || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) || !/^[a-f0-9]{64}$/.test(checksum)) {
		throw new Error('Backup chunk upload metadata is invalid.');
	}

	const formData = new FormData();
	formData.append('metadata', JSON.stringify({chunkIndex, totalChunks, checksum}));
	formData.append('chunk', {
		uri: fileUri,
		name: `backup-${backupId}-${chunkIndex}.bin`,
		type: 'application/octet-stream',
	} as unknown as Blob);
	const response = await fetch(`${getApiBase()}/backups/${encodeURIComponent(backupId)}/chunks`, {
		method: 'POST',
		headers: {Accept: 'application/json', Authorization: `Bearer ${token}`},
		body: formData,
	});
	if (!response.ok) throw new Error(`Backup chunk replay failed with status ${response.status}.`);
}

async function processAuditEvent(
	jobId: string,
	payload: Record<string, unknown>,
	token: string,
): Promise<void> {
	const action = String(payload.action || '').trim();
	const occurredAt = String(payload.occurredAt || '').trim();
	if (!action || !occurredAt) throw new Error('Audit replay is missing action or occurredAt.');
	await apiRequest('/mobile-audit-events', {
		method: 'POST',
		token,
		idempotencyKey: createIdempotencyKey(`offline-audit:${jobId}`),
		body: {...payload, sourceEventId: String(payload.sourceEventId || jobId)},
	});
}

async function processJob(job: OfflineJobRow, token: string): Promise<void> {
	let payload: unknown;
	try {
		payload = await decryptPayload(job.payload_json);
	} catch (error) {
		if (!(error instanceof InvalidQueuePayload)) throw error;
		await deleteJob(job.id);
		return;
	}
	if (!payload || typeof payload !== 'object') {
		await deleteJob(job.id);
		return;
	}

	const resolution = resolveConflict(job.kind, payload as Record<string, unknown>);
	if (resolution.action === 'drop') {
		await deleteJob(job.id);
		return;
	}

	const nextPayload = resolution.payload;
	if (job.kind === 'location-upload') {
		await processLocationUpload(nextPayload, token);
		await deleteJob(job.id);
		return;
	}
	if (job.kind === 'backup-chunk') {
		await processBackupChunk(nextPayload, token);
		await deleteJob(job.id);
		return;
	}
	if (job.kind === 'audit-event') {
		await processAuditEvent(job.id, nextPayload, token);
		await deleteJob(job.id);
		return;
	}
}

async function trimQueue(maxLength = MAX_QUEUE_LENGTH): Promise<void> {
	const database = await getDb();
	const rows = (await database.getAllAsync(
		`SELECT id FROM offline_jobs ORDER BY created_at DESC LIMIT -1 OFFSET ?`,
		maxLength,
	)) as Array<{id: string}>;

	if (!rows.length) {
		return;
	}

	const placeholders = rows.map(() => '?').join(',');
	await database.runAsync(
		`DELETE FROM offline_jobs WHERE id IN (${placeholders})`,
		...rows.map(row => row.id),
	);
}

export async function setOfflineDeviceId(deviceId: string): Promise<void> {
	const normalized = String(deviceId || '').trim();
	if (!normalized) {
		return;
	}
	await SecureStore.setItemAsync(OFFLINE_DEVICE_ID_KEY, normalized, {
		keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
	});
}

export async function getOfflineDeviceId(): Promise<string> {
	return String((await SecureStore.getItemAsync(OFFLINE_DEVICE_ID_KEY)) || '');
}

export async function enqueueJob(kind: OfflineJobKind, payload: unknown) {
	const session = await tokenVault.load();
	const ownerId = String(session?.userId || session?.user?.id || '').trim();
	if (!ownerId) throw new Error('Sign in before queueing offline data.');
	const database = await getDb();
	const id = Crypto.randomUUID();
	const timestamp = nowIso();
	await database.runAsync(
		`INSERT INTO offline_jobs
			(id, kind, payload_json, owner_id, status, attempts, next_attempt_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
		id,
		kind,
		await encryptPayload(payload),
		ownerId,
		timestamp,
		timestamp,
		timestamp,
	);
	await trimQueue();
	return id;
}

export async function processOfflineQueue(options: QueueOptions = {}) {
	const token = String(options.token || '').trim();
	const ownerId = String(options.userId || '').trim();
	if (!token || !ownerId) {
		return {processed: 0, succeeded: 0, failed: 0};
	}

	const maxJobs = Math.max(1, Math.min(200, Number(options.maxJobs || 25)));
	const database = await getDb();
	// Older rows have no trustworthy owner. Also discard rows left behind by an interrupted sign-out or account switch.
	await database.runAsync('DELETE FROM offline_jobs WHERE owner_id IS NULL OR owner_id <> ?', ownerId);
	const jobs = (await database.getAllAsync(
		`SELECT id, kind, payload_json, owner_id, status, attempts, next_attempt_at, created_at, updated_at
		 FROM offline_jobs
		 WHERE status IN ('queued', 'retrying')
			 AND owner_id = ?
			 AND next_attempt_at <= ?
		 ORDER BY created_at ASC
		 LIMIT ?`,
		ownerId,
		nowIso(),
		maxJobs,
	)) as OfflineJobRow[];

	let succeeded = 0;
	let failed = 0;

	for (const job of jobs) {
		try {
			await processJob(job, token);
			succeeded += 1;
		} catch {
			failed += 1;
			await markRetry(job);
		}
	}

	return {
		processed: jobs.length,
		succeeded,
		failed,
	};
}

/** Removes account-scoped queued events and device association at sign-out. */
export async function clearOfflineQueue(): Promise<void> {
	const database = await getDb();
	await database.runAsync('DELETE FROM offline_jobs');
	await SecureStore.deleteItemAsync(OFFLINE_DEVICE_ID_KEY).catch(() => undefined);
	await SecureStore.deleteItemAsync(OFFLINE_QUEUE_KEY).catch(() => undefined);
	queueKeyPromise = null;
}

export async function cleanupOfflineQueue(retentionDays = 14): Promise<void> {
	const days = Math.max(1, Math.min(90, Number(retentionDays) || 14));
	const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
	const database = await getDb();
	await database.runAsync(
		`DELETE FROM offline_jobs
		 WHERE status IN ('failed', 'queued', 'retrying')
			 AND created_at < ?`,
		cutoff,
	);
}

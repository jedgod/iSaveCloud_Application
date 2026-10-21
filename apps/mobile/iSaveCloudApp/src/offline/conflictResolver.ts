import type {OfflineJobKind} from './syncQueue';

type ConflictResolution =
	| {action: 'drop'; payload: Record<string, unknown>}
	| {action: 'keep'; payload: Record<string, unknown>};

function parseDate(value: unknown): number | null {
	const date = new Date(String(value || ''));
	return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function normalizeLocationPayload(
	payload: Record<string, unknown>,
): ConflictResolution {
	const latitude = Number(payload.latitude ?? payload.lat);
	const longitude = Number(payload.longitude ?? payload.lng);

	if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
		return {action: 'drop', payload};
	}

	const capturedAtTs = parseDate(payload.capturedAt);
	if (capturedAtTs && capturedAtTs < Date.now() - 30 * 24 * 60 * 60 * 1000) {
		// Drop records older than 30 days; they are no longer actionable.
		return {action: 'drop', payload};
	}

	return {
		action: 'keep',
		payload: {
			...payload,
			latitude: Number(latitude.toFixed(6)),
			longitude: Number(longitude.toFixed(6)),
			accuracy: Number(payload.accuracy ?? 0) || undefined,
			capturedAt:
				typeof payload.capturedAt === 'string'
					? payload.capturedAt
					: new Date().toISOString(),
		},
	};
}

export function resolveConflict(
	kind: OfflineJobKind,
	payload: Record<string, unknown>,
): ConflictResolution {
	if (kind === 'location-upload') {
		return normalizeLocationPayload(payload);
	}

	return {action: 'keep', payload};
}


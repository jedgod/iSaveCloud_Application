export function isOnLegalHold(metadata: unknown): boolean;
export function assertNotOnLegalHold(backup: { metadata?: unknown } | null | undefined): void;
export function legalHoldResponse(res: unknown): unknown;
export const NOT_ON_HOLD_SQL: string;
export class LegalHoldError extends Error { code: string; status: number }

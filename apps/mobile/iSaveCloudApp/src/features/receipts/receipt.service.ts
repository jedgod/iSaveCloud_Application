import {getApiBase} from '../../services/api';
import {appendNativeFile, sendAuthenticatedNativeMultipart} from '../../services/multipart';

/**
 * Smart Receipt Vault client (apps/api/src/receipts/router.js). A receipt can be stored with or without a device. The server
 * stores it privately, scans it for malware, and only then reads it; the owner confirms every field. Linking a receipt to a
 * device records evidence and never changes who owns the device.
 */

export type ReceiptSource = 'CAMERA' | 'GALLERY' | 'FILE_UPLOAD';
export type ReceiptUpload = {uri: string; fileName: string; mimeType: string; source: ReceiptSource};
export type ReceiptStatus = 'QUARANTINED' | 'SCANNING' | 'PROCESSING' | 'NEEDS_REVIEW' | 'REVIEWED' | 'LINKED' | 'REJECTED_MALWARE' | 'FAILED' | 'DELETED';
export type ReceiptFields = {
  merchantName?: string | null;
  purchaseDate?: string | null;
  totalAmount?: string | number | null;
  subtotal?: string | number | null;
  tax?: string | number | null;
  currency?: string | null;
  invoiceNumber?: string | null;
  paymentLast4?: string | null;
  notes?: string | null;
};
export type ReceiptSummary = {
  id: string;
  fileName: string;
  status: ReceiptStatus;
  scanStatus: string;
  extractionStatus: string | null;
  suggested: ReceiptFields;
  confirmed: ReceiptFields;
  possibleDuplicate: boolean;
  deviceId: string | null;
  warrantyUntil: string | null;
  returnUntil: string | null;
  userConfirmedAt: string | null;
  createdAt: string;
};

export const RECEIPT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
export const RECEIPT_MAX_BYTES = 15 * 1024 * 1024;

export class ReceiptApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly receiptId?: string) {
    super(message);
  }
}

function parse(body: string): Record<string, unknown> {
  try { return JSON.parse(body || '{}'); } catch { return {}; }
}

async function request<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${getApiBase()}${path}`, {
    ...init,
    headers: {Accept: 'application/json', Authorization: `Bearer ${token}`, ...(init.body ? {'Content-Type': 'application/json'} : {}), ...(init.headers || {})},
  });
  const result = parse(await response.text());
  if (!response.ok) throw new ReceiptApiError(String(result.error || 'The receipt request could not be completed.'), response.status, result.code as string | undefined);
  return result as T;
}

/**
 * Uploads one receipt. 202 = stored and queued for the malware scan. 409 RECEIPT_DUPLICATE_FILE carries the existing receiptId;
 * 402 RECEIPT_QUOTA_REACHED = the plan's monthly limit; 402 TRIAL_EXPIRED = subscription needed.
 */
export async function uploadReceipt(token: string, receipt: ReceiptUpload): Promise<{receiptId: string; status: ReceiptStatus; message: string}> {
  if (!RECEIPT_MIME_TYPES.includes(receipt.mimeType)) throw new ReceiptApiError('Upload a PDF, JPEG, PNG, WebP or HEIC receipt.', 415, 'RECEIPT_FILE_INVALID');
  const formData = new FormData();
  formData.append('source', receipt.source);
  appendNativeFile(formData, 'file', {name: receipt.fileName, type: receipt.mimeType, uri: receipt.uri});
  const response = await sendAuthenticatedNativeMultipart(`${getApiBase()}/receipts`, formData, token, {Accept: 'application/json'});
  const result = parse(response.body);
  if (response.status !== 202 && (response.status < 200 || response.status >= 300)) {
    throw new ReceiptApiError(String(result.error || 'The receipt could not be uploaded.'), response.status, result.code as string | undefined, result.receiptId as string | undefined);
  }
  return {receiptId: String(result.receiptId || ''), status: (result.status as ReceiptStatus) || 'QUARANTINED', message: String(result.message || '')};
}

export const listReceipts = (token: string, deviceId?: string) =>
  request<{receipts: ReceiptSummary[]; nextBefore: string | null}>(token, `/receipts${deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : ''}`);

export const getReceipt = (token: string, id: string) => request<ReceiptSummary & {
  analysis: {findings: Array<{category: string; severity: string; explanation: string}>; limitations: string[]} | null;
  identifiersFound: Array<{type: string; masked: string}>;
  suggestedDevices: Array<{deviceId: string; matchedBy: string; maskedIdentifier: string}>;
}>(token, `/receipts/${encodeURIComponent(id)}`);

export const reviewReceipt = (token: string, id: string, fields: ReceiptFields & {documentType?: string; warrantyUntil?: string | null; returnUntil?: string | null}) =>
  request<{id: string; status: ReceiptStatus; possibleDuplicate: boolean}>(token, `/receipts/${encodeURIComponent(id)}/review`, {method: 'PATCH', body: JSON.stringify(fields)});

export const linkReceiptToDevice = (token: string, id: string, deviceId: string) =>
  request<{status: ReceiptStatus; identifierMatch: boolean; ownershipChanged: false}>(token, `/receipts/${encodeURIComponent(id)}/link-device`, {method: 'POST', body: JSON.stringify({deviceId})});

export const getReceiptQuota = (token: string) => request<{limit: number | null; used: number; resetsAt: string}>(token, '/receipts/quota');

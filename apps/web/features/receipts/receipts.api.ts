import {buildLiveApiUrl, liveRequest} from '@/lib/live-api-client';

/** Smart Receipt Vault API (apps/api/src/receipts/router.js). Suggested fields are machine-read candidates, never confirmed facts. */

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
export type ReceiptFinding = {category: string; severity: 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH'; explanation: string; evidenceReferences: string[]; confidence: number};
export type Receipt = {
  id: string;
  source: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: ReceiptStatus;
  scanStatus: 'PENDING' | 'CLEAN' | 'INFECTED' | 'NOT_SCANNED';
  extractionStatus: 'EXTRACTED' | 'NO_TEXT' | 'OCR_UNAVAILABLE' | 'FAILED' | null;
  suggested: ReceiptFields;
  confirmed: ReceiptFields;
  possibleDuplicate: boolean;
  duplicateReviewed: boolean;
  deviceId: string | null;
  warrantyUntil: string | null;
  returnUntil: string | null;
  userConfirmedAt: string | null;
  createdAt: string;
};
export type ReceiptDetail = Receipt & {
  analysis: {classification: string; findings: ReceiptFinding[]; limitations: string[]; requiresHumanReview: boolean; schemaVersion: string} | null;
  identifiersFound: Array<{type: string; masked: string}>;
  suggestedDevices: Array<{deviceId: string; matchedBy: string; maskedIdentifier: string}>;
  timeline: Array<{action: string; at: string}>;
};
export type ReceiptReviewInput = ReceiptFields & {documentType?: string; warrantyUntil?: string | null; returnUntil?: string | null};

export const RECEIPT_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic';
export const RECEIPT_MAX_BYTES = 15 * 1024 * 1024;

export function listReceipts(params: {deviceId?: string; before?: string} = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as Array<[string, string]>).toString();
  return liveRequest<{receipts: Receipt[]; nextBefore: string | null}>(`/receipts${query ? `?${query}` : ''}`);
}
export const getReceipt = (id: string) => liveRequest<ReceiptDetail>(`/receipts/${encodeURIComponent(id)}`);
export const getReceiptQuota = () => liveRequest<{limit: number | null; used: number; resetsAt: string}>('/receipts/quota');

export function uploadReceipt(file: File, source: 'CAMERA' | 'GALLERY' | 'FILE_UPLOAD' = 'FILE_UPLOAD') {
  const form = new FormData();
  form.append('source', source);
  form.append('file', file);
  return liveRequest<{receiptId: string; status: ReceiptStatus; message: string}>('/receipts', {method: 'POST', body: form});
}
export const reviewReceipt = (id: string, input: ReceiptReviewInput) =>
  liveRequest<{id: string; status: ReceiptStatus; possibleDuplicate: boolean; findings: ReceiptFinding[]}>(`/receipts/${encodeURIComponent(id)}/review`, {method: 'PATCH', body: JSON.stringify(input)});
export const linkReceiptToDevice = (id: string, deviceId: string) =>
  liveRequest<{status: ReceiptStatus; identifierMatch: boolean; ownershipChanged: false}>(`/receipts/${encodeURIComponent(id)}/link-device`, {method: 'POST', body: JSON.stringify({deviceId})});
export const unlinkReceipt = (id: string) => liveRequest(`/receipts/${encodeURIComponent(id)}/link-device`, {method: 'DELETE'});
export const dismissReceiptDuplicate = (id: string) => liveRequest(`/receipts/${encodeURIComponent(id)}/dismiss-duplicate`, {method: 'POST'});
export const deleteReceipt = (id: string) => liveRequest(`/receipts/${encodeURIComponent(id)}`, {method: 'DELETE'});
/** Same-origin authenticated download (the server answers as an attachment). */
export const receiptFileUrl = (id: string) => buildLiveApiUrl(`/receipts/${encodeURIComponent(id)}/file`);

/** The API answers errors as JSON {error, code}; liveRequest throws the raw body. */
export function receiptErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(text);
    if (parsed?.code === 'RECENT_AUTH_REQUIRED' || parsed?.code === 'REAUTH_REQUIRED') return 'Sign in again to delete receipts.';
    return parsed?.error || parsed?.message || 'The request could not be completed.';
  } catch {
    return text || 'The request could not be completed.';
  }
}

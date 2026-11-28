import type {
  OwnershipDocument,
  OwnershipDownloadUrl,
  OwnershipEvidenceEvent,
} from '@isavecloud/shared-contracts';
import {deviceRequest} from './device-api-client';

export async function listOwnershipDocuments(deviceId: string): Promise<OwnershipDocument[]> {
  const result = await deviceRequest<{documents?: OwnershipDocument[]} | OwnershipDocument[]>(
    `/devices/${encodeURIComponent(deviceId)}/ownership-documents`,
  );
  return Array.isArray(result) ? result : result.documents || [];
}

export async function getOwnershipEvidenceTimeline(deviceId: string): Promise<OwnershipEvidenceEvent[]> {
  const result = await deviceRequest<{events?: OwnershipEvidenceEvent[]} | OwnershipEvidenceEvent[]>(
    `/devices/${encodeURIComponent(deviceId)}/ownership-evidence`,
  );
  return Array.isArray(result) ? result : result.events || [];
}

export type OwnershipDocumentType = 'PURCHASE_RECEIPT' | 'INVOICE' | 'WARRANTY_CARD' | 'DEVICE_BOX' | 'DEVICE_PHOTO';
export type OwnershipMetadataInput = {merchantName: string; purchaseDate: string; totalAmount: string; invoiceNumber: string; purchaserName: string; deviceIdentifier: string};
export type OwnershipUploadResult = {
  id: string;
  documentType: string;
  verificationStatus: string;
  ownershipScore: number | null;
  /** MATCH / NO_MATCH: whether the serial number or IMEI shown on the document is the one on record for this device. */
  identifierMatch: 'MATCH' | 'NO_MATCH' | 'NOT_PROVIDED' | 'NOTHING_ON_RECORD';
};

/** Reads suggested fields (merchant, date, total, invoice number) out of a PDF. Images are not read; the owner fills the fields in. */
export async function extractOwnershipDocument(file: File): Promise<{extractionStatus: string; suggestedMetadata: Partial<OwnershipMetadataInput>}> {
  const form = new FormData();
  form.append('file', file);
  return deviceRequest('/ownership-documents/extract', {method: 'POST', body: form});
}

export async function uploadOwnershipDocument(deviceId: string, input: {file: File; type: OwnershipDocumentType; metadata: OwnershipMetadataInput}): Promise<OwnershipUploadResult> {
  const form = new FormData();
  form.append('file', input.file);
  form.append('type', input.type);
  form.append('source', 'FILES');
  form.append('metadata', JSON.stringify(input.metadata));
  return deviceRequest(`/devices/${encodeURIComponent(deviceId)}/ownership-documents`, {method: 'POST', body: form});
}

export function getOwnershipDocumentDownloadUrl(documentId: string): Promise<OwnershipDownloadUrl> {
  return deviceRequest(`/ownership-documents/${encodeURIComponent(documentId)}/download-url`);
}
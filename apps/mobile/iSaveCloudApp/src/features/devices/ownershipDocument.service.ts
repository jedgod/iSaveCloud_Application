import {getApiBase} from '../../services/api';
import {appendNativeFile, sendAuthenticatedNativeMultipart} from '../../services/multipart';
import type {
  ExtractionStatus,
  OwnershipDocumentDraft,
  OwnershipDocumentStatus,
  ReceiptMetadata,
} from './receipt.types';

export type OwnershipDocumentRecord = {
  createdAt: string;
  documentType: string;
  extractionStatus: ExtractionStatus;
  fileName: string;
  id: string;
  ownershipScore: number;
  status: string;
  userConfirmed: boolean;
  verificationStatus: OwnershipDocumentStatus;
};

export async function getOwnershipDocuments(token: string, deviceId: string) {
  const response = await fetch(`${getApiBase()}/devices/${deviceId}/ownership-documents`, {
    headers: {Authorization: `Bearer ${token}`},
  });
  const result = await response.json().catch(() => ({})) as {
    documents?: OwnershipDocumentRecord[];
    error?: string;
  };
  if (!response.ok) throw new Error(result.error || 'Unable to load ownership documents.');
  return result.documents || [];
}

export type OwnershipUploadResult = {
  id: string;
  ownershipScore: number | null;
  verificationStatus: string;
  /** Whether the serial number / IMEI shown on the document is the one on record for this device. */
  identifierMatch: 'MATCH' | 'NO_MATCH' | 'NOT_PROVIDED' | 'NOTHING_ON_RECORD';
};

/** Uploads one ownership document for a device that is already registered. A reviewer approves it; uploading alone verifies nothing. */
export async function uploadOwnershipDocument(token: string, deviceId: string, document: OwnershipDocumentDraft): Promise<OwnershipUploadResult> {
  const formData = new FormData();
  appendNativeFile(formData, 'file', {name: document.fileName, type: document.mimeType, uri: document.uri});
  formData.append('type', document.type);
  formData.append('source', document.source);
  formData.append('metadata', JSON.stringify(document.metadata));
  const response = await sendAuthenticatedNativeMultipart(
    `${getApiBase()}/devices/${encodeURIComponent(deviceId)}/ownership-documents`,
    formData,
    token,
    {Accept: 'application/json'},
  );
  const result = parseJson(response.body) as Partial<OwnershipUploadResult> & {error?: string};
  if (response.status < 200 || response.status >= 300) throw new Error(result.error || 'The document could not be uploaded.');
  return {
    id: String(result.id || ''),
    ownershipScore: typeof result.ownershipScore === 'number' ? result.ownershipScore : null,
    verificationStatus: String(result.verificationStatus || 'PENDING_REVIEW'),
    identifierMatch: result.identifierMatch || 'NOT_PROVIDED',
  };
}

export async function extractOwnershipDocument(
  token: string,
  document: OwnershipDocumentDraft,
): Promise<{extractionStatus: 'EXTRACTED' | 'FAILED'; suggestedMetadata: Partial<ReceiptMetadata>}> {
  const formData = new FormData();
  appendNativeFile(formData, 'file', {
    name: document.fileName,
    type: document.mimeType,
    uri: document.uri,
  });

  const response = await sendAuthenticatedNativeMultipart(
    `${getApiBase()}/ownership-documents/extract`,
    formData,
    token,
    {Accept: 'application/json'},
  );
  const result = parseJson(response.body) as {
    error?: string;
    extractionStatus?: 'EXTRACTED' | 'FAILED';
    suggestedMetadata?: Partial<ReceiptMetadata>;
  };
  if (response.status < 200 || response.status >= 300) throw new Error(result.error || 'Document extraction failed.');
  return {
    extractionStatus: result.extractionStatus || 'FAILED',
    suggestedMetadata: result.suggestedMetadata || {},
  };
}

function parseJson(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

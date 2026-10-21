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

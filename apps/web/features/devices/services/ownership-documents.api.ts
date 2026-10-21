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

export function getOwnershipDocumentDownloadUrl(documentId: string): Promise<OwnershipDownloadUrl> {
  return deviceRequest(`/ownership-documents/${encodeURIComponent(documentId)}/download-url`);
}
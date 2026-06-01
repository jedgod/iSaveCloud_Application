import { api } from './api';

const PART_SIZE = 8 * 1024 * 1024;

export async function multipartUpload(file: File, onProgress?: (pct: number) => void) {
  const init = await api.raw.post('/uploads/multipart/initiate', {
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
  });
  const uploadId = init.data.uploadId;
  const parts: { ETag: string; PartNumber: number }[] = [];
  const totalParts = Math.ceil(file.size / PART_SIZE);

  for (let i = 0; i < totalParts; i++) {
    const partNumber = i + 1;
    const { data } = await api.raw.post(`/uploads/multipart/${uploadId}/part-url`, { partNumber });
    const blob = file.slice(i * PART_SIZE, Math.min(file.size, (i + 1) * PART_SIZE));
    const put = await fetch(data.url, { method: 'PUT', body: blob });
    const etag = put.headers.get('etag')?.replaceAll('"', '');
    if (!put.ok || !etag) throw new Error(`Failed uploading part ${partNumber}`);
    parts.push({ ETag: etag, PartNumber: partNumber });
    onProgress?.(Math.round((partNumber / totalParts) * 100));
  }

  const complete = await api.raw.post(`/uploads/multipart/${uploadId}/complete`, { parts });
  return complete.data;
}

export async function processFile(job: any) {
  const { fileId, storageKey, mimeType } = job.data;
  console.log('[file-processing]', { fileId, storageKey, mimeType });
  // TODO: generate preview thumbnails, scan for malware, extract metadata, index text.
}

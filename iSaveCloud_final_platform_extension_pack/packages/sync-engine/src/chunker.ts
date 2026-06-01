export function chunkFileBuffer(buffer: Buffer, chunkSizeBytes = 8 * 1024 * 1024) {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < buffer.length; offset += chunkSizeBytes) chunks.push(buffer.subarray(offset, offset + chunkSizeBytes));
  return chunks.map((chunk, index) => ({ index, size: chunk.length, chunk }));
}

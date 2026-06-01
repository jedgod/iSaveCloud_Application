import crypto from 'crypto';
export function hashChunk(chunk: Buffer) { return crypto.createHash('sha256').update(chunk).digest('hex'); }
export function diffChunkHashes(localHashes: string[], remoteHashes: string[]) {
  const remote = new Set(remoteHashes);
  return localHashes.map((hash,index)=>({hash,index})).filter(item=>!remote.has(item.hash));
}

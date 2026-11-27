import { createHash } from 'node:crypto';
// Key management is injected. Do not use application secrets as signing keys.
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export function canonicalEvidence(events) {
  return events.map(e=>JSON.stringify([String(e.seq),String(e.event_hash)])).join('\n');
}
export async function createCheckpoint({pool,kms,scope='global',fromSeq,toSeq}) {
  if (!pool || !kms?.sign || !kms?.keyId) throw Error('KMS unavailable: fail closed');
  if(!Number.isSafeInteger(fromSeq)||!Number.isSafeInteger(toSeq)||fromSeq<1||toSeq<fromSeq) throw Error('invalid range');
  const client=await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`r6-checkpoint:${scope}`]);
    // Integration requirement: r6_audit_chain must be the authoritative append-only sequence.
    const {rows}=await client.query('SELECT seq,event_hash FROM r6_audit_chain WHERE scope=$1 AND seq BETWEEN $2 AND $3 ORDER BY seq',[scope,fromSeq,toSeq]);
    if(rows.length!==toSeq-fromSeq+1) throw Error('missing audit sequence; refusing checkpoint');
    const rootHash=sha256(canonicalEvidence(rows));
    const payload=Buffer.from(JSON.stringify({version:1,scope,fromSeq,toSeq,rootHash}));
    const signature=await kms.sign(payload); // provider-specific AWS/GCP/Azure HSM adapter
    if(!Buffer.isBuffer(signature)||!signature.length) throw Error('KMS signing failed');
    await client.query(`INSERT INTO r6_evidence_checkpoints(tenant_scope,from_seq,to_seq,root_hash,signature,kms_key_id,algorithm)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[scope,fromSeq,toSeq,rootHash,signature,kms.keyId,kms.algorithm||'ECDSA_SHA_256']);
    await client.query('COMMIT');
    return {scope,fromSeq,toSeq,rootHash};
  } catch(e){await client.query('ROLLBACK').catch(()=>{});throw e} finally{client.release()}
}

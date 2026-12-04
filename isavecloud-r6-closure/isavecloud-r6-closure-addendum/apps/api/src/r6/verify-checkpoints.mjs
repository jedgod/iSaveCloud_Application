import {createHash} from 'node:crypto';
import {canonicalEvidence} from './checkpoint.mjs';
export async function verifyCheckpoint({pool,kms,id}) {
 if(!kms?.verify) throw Error('KMS verification unavailable');
 const {rows:[record]}=await pool.query('SELECT id,tenant_scope,from_seq,to_seq,root_hash,signature,kms_key_id FROM r6_evidence_checkpoints WHERE id=$1',[id]);
 if(!record) throw Error('checkpoint missing');
 if(record.kms_key_id!==kms.keyId) throw Error('KMS key mismatch');
 const fromSeq=Number(record.from_seq),toSeq=Number(record.to_seq);
 const {rows}=await pool.query('SELECT seq,event_hash FROM r6_audit_chain WHERE scope=$1 AND seq BETWEEN $2 AND $3 ORDER BY seq',[record.tenant_scope,fromSeq,toSeq]);
 if(rows.length!==toSeq-fromSeq+1) throw Error('audit gap');
 const hash=createHash('sha256').update(canonicalEvidence(rows)).digest('hex');
 if(hash!==record.root_hash) throw Error('audit hash mismatch');
 const payload=Buffer.from(JSON.stringify({version:1,scope:record.tenant_scope,fromSeq,toSeq,rootHash:hash}));
 if(!await kms.verify(payload,record.signature)) throw Error('invalid KMS signature');
 return {verified:true,id:record.id};
}

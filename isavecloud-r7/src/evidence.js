import {newId} from './crypto.js';
import {transaction} from './commands.js';
import {appendAudit} from './audit.js';
export async function recordEvidence({pool,ownerId,incidentId,objectRef,sha256,classification,retentionUntil}){
 if(!/^[a-f0-9]{64}$/.test(sha256)||!/^vault:[a-zA-Z0-9/_-]{1,256}$/.test(objectRef))throw Error('Invalid evidence reference');
 return transaction(pool,async c=>{
 const incident=await c.query('SELECT 1 FROM r7.incidents WHERE id=$1 AND owner_id=$2',[incidentId,ownerId]);if(!incident.rowCount)throw Object.assign(Error('Not found'),{status:404});
 const id=newId();await c.query('INSERT INTO r7.evidence(id,owner_id,incident_id,object_ref,sha256,classification,retention_until) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,ownerId,incidentId,objectRef,sha256,classification,retentionUntil]);
 await appendAudit(c,{ownerId,type:'EVIDENCE_REGISTERED',objectId:id,details:{incidentId,sha256}});return {id};
 });
}

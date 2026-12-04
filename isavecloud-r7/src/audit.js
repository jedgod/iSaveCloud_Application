import {newId,sha256,stable} from './crypto.js';
// Caller must supply an active pg transaction client. All chain writes serialized by audit_head row lock.
export async function appendAudit(client,{ownerId=null,type,objectId=null,details={}}){
 const h=await client.query('SELECT last_hash FROM r7.audit_head WHERE singleton=true FOR UPDATE');
 const prev=h.rows[0].last_hash,eventId=newId();
 const event={eventId,ownerId,type,objectId,details};
 const hash=sha256(prev+'\n'+stable(event));
 await client.query('INSERT INTO r7.audit_chain(event_id,owner_id,event_type,object_id,details,prev_hash,entry_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[eventId,ownerId,type,objectId,JSON.stringify(details),prev,hash]);
 await client.query('UPDATE r7.audit_head SET last_hash=$1 WHERE singleton=true',[hash]);
 return {eventId,hash};
}

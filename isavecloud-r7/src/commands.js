import {newId,sha256} from './crypto.js';
import {evaluate} from './policy.js';
import {appendAudit} from './audit.js';
export async function transaction(pool,fn){const c=await pool.connect();try{await c.query('BEGIN');const out=await fn(c);await c.query('COMMIT');return out;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function enqueue({pool,actor,deviceId,action,requestKey,stepUp,payload={}}){
 if(typeof requestKey!=='string'||requestKey.length<16||requestKey.length>128)throw Object.assign(new Error('Invalid idempotency key'),{status:400,code:'BAD_REQUEST_KEY'});
 return transaction(pool,async c=>{
  const d=await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE',[deviceId]);
  const disputed=await c.query("SELECT 1 FROM r7.disputes WHERE device_id=$1 AND status IN ('open','review') LIMIT 1",[deviceId]);
  const decision=evaluate({actor,device:d.rows[0],action,stepUp,disputed:!!disputed.rowCount});
  if(!decision.allow)throw Object.assign(new Error('Denied'),{status:403,code:decision.code});
  const id=newId();
  const q=await c.query(`INSERT INTO r7.commands(id,owner_id,device_id,action,request_key,payload,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,now()+interval '5 minutes')
   ON CONFLICT(owner_id,request_key) DO NOTHING RETURNING *`,[id,actor.id,deviceId,action,requestKey,JSON.stringify(payload)]);
  if(!q.rowCount){const old=await c.query('SELECT * FROM r7.commands WHERE owner_id=$1 AND request_key=$2',[actor.id,requestKey]);if(old.rows[0]?.action!==action||old.rows[0]?.device_id!==deviceId||sha256(old.rows[0]?.payload)!==sha256(payload))throw Object.assign(new Error('Conflict'),{status:409,code:'IDEMPOTENCY_CONFLICT'});return old.rows[0];}
  await appendAudit(c,{ownerId:actor.id,type:'COMMAND_QUEUED',objectId:id,details:{deviceId,action}});
  return q.rows[0];
 });
}
export async function pull({pool,deviceId}){return transaction(pool,async c=>{
 const q=await c.query(`SELECT * FROM r7.commands WHERE device_id=$1 AND expires_at>now() AND
 (state='pending' OR (state='leased' AND lease_until<now())) ORDER BY created_at ASC LIMIT 10 FOR UPDATE SKIP LOCKED`,[deviceId]);
 for(const row of q.rows)await c.query("UPDATE r7.commands SET state='leased',lease_until=now()+interval '45 seconds',leased_at=now() WHERE id=$1",[row.id]);
 return q.rows.map(r=>({id:r.id,action:r.action,payload:r.payload,expiresAt:r.expires_at}));
});}
export async function acknowledge({pool,deviceId,commandId,receiptHash,verifiedKeyId}){
 if(!/^[a-f0-9]{64}$/.test(receiptHash))throw Object.assign(new Error('Bad receipt'),{status:400,code:'BAD_RECEIPT'});
 return transaction(pool,async c=>{
 const q=await c.query('SELECT * FROM r7.commands WHERE id=$1 AND device_id=$2 FOR UPDATE',[commandId,deviceId]);const row=q.rows[0];
 if(!row)throw Object.assign(new Error('Not found'),{status:404,code:'NOT_FOUND'});
 if(row.state==='acknowledged')return {status:'acknowledged'};
 if(row.state!=='leased'||new Date(row.expires_at).getTime()<=Date.now()||!row.lease_until||new Date(row.lease_until).getTime()<=Date.now())throw Object.assign(new Error('Expired'),{status:409,code:'COMMAND_NOT_ACTIVE'});
 await c.query('INSERT INTO r7.command_receipts(command_id,device_id,receipt_hash,verified_key_id) VALUES($1,$2,$3,$4)',[commandId,deviceId,receiptHash,verifiedKeyId]);
 await c.query("UPDATE r7.commands SET state='acknowledged',acknowledged_at=now() WHERE id=$1",[commandId]);
 await appendAudit(c,{ownerId:row.owner_id,type:'COMMAND_ACKNOWLEDGED',objectId:commandId,details:{deviceId,verifiedKeyId}});
 return {status:'acknowledged'};
 });
}

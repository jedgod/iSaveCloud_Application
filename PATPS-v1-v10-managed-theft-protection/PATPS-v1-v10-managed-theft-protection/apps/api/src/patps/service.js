'use strict';
const crypto=require('crypto');
const adaptersDefault=require('./adapters');
const {canonical,sha256,token}=require('./crypto');

class PatpsError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
function createPatpsService({pool,adapters=adaptersDefault,env=process.env}) {
  async function txrun(fn) {
    const c=await pool.connect();
    try { await c.query('BEGIN'); const v=await fn(c); await c.query('COMMIT'); return v; }
    catch(e){try{await c.query('ROLLBACK')}catch(_){} throw e;}
    finally{c.release();}
  }
  async function owner(c,userId,deviceId) {
    const r=await c.query(`SELECT id,"userId",name,trust_status FROM devices WHERE id=$1 AND "userId"=$2 FOR UPDATE`,[deviceId,userId]);
    if(!r.rows[0])throw new PatpsError(404,'DEVICE_NOT_FOUND','Device not found');
    if(String(r.rows[0].trust_status||'').toLowerCase()!=='verified')throw new PatpsError(403,'DEVICE_NOT_VERIFIED','Verified ownership is required');
    return r.rows[0];
  }
  async function managed(c,userId,deviceId) {
    const r=await c.query(`SELECT * FROM patps_management_enrollments WHERE user_id=$1 AND device_id=$2 AND status='VERIFIED' ORDER BY verified_at DESC LIMIT 1 FOR UPDATE`,[userId,deviceId]);
    if(!r.rows[0])throw new PatpsError(409,'MANAGEMENT_REQUIRED','Verified managed enrollment is required');
    return r.rows[0];
  }
  async function audit(c,event){await adapters.verifyR7AuditAppend(c,event);}
  async function preventWipe({userId,deviceId,key,session}) {
    if(!key||key.length<16)throw new PatpsError(400,'IDEMPOTENCY_REQUIRED','Idempotency-Key required');
    await adapters.verifyRecentStepUp(session,userId,deviceId,'PREVENT_WIPE');
    return txrun(async c=>{
      const d=await owner(c,userId,deviceId),m=await managed(c,userId,deviceId);
      const old=await c.query(`SELECT response FROM patps_idempotency WHERE user_id=$1 AND key=$2 AND expires_at>NOW()`,[userId,key]);
      if(old.rows[0])return old.rows[0].response;
      const id=crypto.randomUUID(),nonce=token();
      const payload={commandId:id,deviceId,command:'PREVENT_WIPE',enrollmentId:m.enrollment_id,nonce};
      const digest=sha256(canonical(payload));
      await c.query(`INSERT INTO patps_commands(id,user_id,device_id,enrollment_id,command,state,nonce,payload,payload_digest,expires_at) VALUES($1,$2,$3,$4,'PREVENT_WIPE','QUEUED',$5,$6::jsonb,$7,NOW()+INTERVAL '15 minutes')`,
        [id,userId,d.id,m.enrollment_id,nonce,JSON.stringify(payload),digest]);
      const response={commandId:id,state:'QUEUED',command:'PREVENT_WIPE'};
      await c.query(`INSERT INTO patps_idempotency(user_id,key,response,expires_at) VALUES($1,$2,$3::jsonb,NOW()+INTERVAL '24 hours')`,[userId,key,JSON.stringify(response)]);
      await audit(c,{action:'PATPS_PREVENT_WIPE_REQUESTED',userId,deviceId,commandId:id,enrollmentId:m.enrollment_id,digest});
      return response;
    });
  }
  async function remoteWipe({userId,deviceId,key,typedConfirmation,session,recoveryCaseId}) {
    if(env.PATPS_REMOTE_WIPE_ENABLED!=='true')throw new PatpsError(503,'WIPE_DISABLED','Remote Wipe disabled pending certification');
    if(!key||key.length<16)throw new PatpsError(400,'IDEMPOTENCY_REQUIRED','Idempotency-Key required');
    await adapters.verifyRecentStepUp(session,userId,deviceId,'REMOTE_WIPE');
    return txrun(async c=>{
      const d=await owner(c,userId,deviceId);
      if(typedConfirmation!==`WIPE ${d.name}`)throw new PatpsError(400,'CONFIRMATION_MISMATCH','Typed confirmation does not match');
      const m=await managed(c,userId,deviceId);
      await adapters.verifyManagementAttestation(d,m);
      await adapters.verifyRecoveryReview(c,userId,deviceId,recoveryCaseId);
      const backup=await adapters.verifyBackupReadiness(c,userId,deviceId);
      if(!backup||backup.ready!==true)throw new PatpsError(409,'BACKUP_NOT_READY','Verified recoverable backup required');
      const old=await c.query(`SELECT response FROM patps_idempotency WHERE user_id=$1 AND key=$2 AND expires_at>NOW()`,[userId,key]);
      if(old.rows[0])return old.rows[0].response;
      const active=await c.query(`SELECT id FROM patps_commands WHERE device_id=$1 AND command='REMOTE_WIPE' AND state=ANY($2) FOR UPDATE`,[deviceId,['QUEUED','LEASED','DELIVERED','ACKNOWLEDGED','RUNNING']]);
      if(active.rows.length)throw new PatpsError(409,'WIPE_PENDING','An active wipe request already exists');
      const id=crypto.randomUUID(),nonce=token();
      const payload={commandId:id,deviceId,command:'REMOTE_WIPE',enrollmentId:m.enrollment_id,backupId:backup.backupId,nonce};
      const digest=sha256(canonical(payload));
      await c.query(`INSERT INTO patps_commands(id,user_id,device_id,enrollment_id,command,state,nonce,payload,payload_digest,expires_at,recovery_case_id) VALUES($1,$2,$3,$4,'REMOTE_WIPE','QUEUED',$5,$6::jsonb,$7,NOW()+INTERVAL '10 minutes',$8)`,
        [id,userId,deviceId,m.enrollment_id,nonce,JSON.stringify(payload),digest,recoveryCaseId]);
      const response={commandId:id,state:'QUEUED',command:'REMOTE_WIPE',backupId:backup.backupId,completion:'WAITING_FOR_SIGNED_OS_RECEIPT'};
      await c.query(`INSERT INTO patps_idempotency(user_id,key,response,expires_at) VALUES($1,$2,$3::jsonb,NOW()+INTERVAL '24 hours')`,[userId,key,JSON.stringify(response)]);
      await audit(c,{action:'PATPS_REMOTE_WIPE_QUEUED',userId,deviceId,commandId:id,enrollmentId:m.enrollment_id,recoveryCaseId,backupId:backup.backupId,digest});
      return response;
    });
  }
  async function status({userId,deviceId}) {
    const r=await pool.query(`SELECT management_mode,status AS enrollment_status,verified_at FROM patps_management_enrollments WHERE user_id=$1 AND device_id=$2 ORDER BY created_at DESC LIMIT 1`,[userId,deviceId]);
    return r.rows[0]||{management_mode:null,enrollment_status:'ENROLLMENT_REQUIRED'};
  }
  async function receipt({deviceId,commandId,body}) {
    return txrun(async c=>{
      const r=await c.query(`SELECT * FROM patps_commands WHERE id=$1 AND device_id=$2 FOR UPDATE`,[commandId,deviceId]);
      const cmd=r.rows[0];
      if(!cmd||!['DELIVERED','ACKNOWLEDGED','RUNNING'].includes(cmd.state))throw new PatpsError(409,'COMMAND_STATE','Command not awaiting result');
      if(body.nonce!==cmd.nonce||body.payloadDigest!==cmd.payload_digest)throw new PatpsError(401,'RECEIPT_BINDING','Receipt binding invalid');
      await adapters.verifyDeviceReceipt(deviceId,cmd,body);
      const ok=body.success===true&&body.osResult==='ERASE_COMPLETED';
      await c.query(`UPDATE patps_commands SET state=$2,result=$3::jsonb,completed_at=NOW() WHERE id=$1`,[commandId,ok?'COMPLETED':'FAILED',JSON.stringify(body)]);
      await audit(c,{action:ok?'PATPS_WIPE_OS_CONFIRMED':'PATPS_WIPE_FAILED',deviceId,commandId,receiptDigest:sha256(canonical(body))});
      return {commandId,state:ok?'COMPLETED':'FAILED'};
    });
  }
  return {preventWipe,remoteWipe,status,receipt};
}
module.exports={createPatpsService,PatpsError};

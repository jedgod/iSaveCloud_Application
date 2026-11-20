const crypto=require('crypto');const {Router}=require('express');const {pool}=require('../db');const {requireAuth}=require('../middleware/auth');
const router=Router();let schemaPromise;
const TYPES=new Set(['REMOTE_LOCK','LOCK_DEVICE','LOST_MODE','PLAY_ALARM','LOCATE_DEVICE','REMOTE_LOCATE']);
function secret(name){const value=process.env[name];if(!value||value.length<32)throw new Error(`${name} is not configured`);return value}
function hmac(value,key){return crypto.createHmac('sha256',key).update(value).digest('hex')}
function equal(a,b){const x=Buffer.from(String(a||''),'hex'),y=Buffer.from(String(b||''),'hex');return x.length===y.length&&x.length>0&&crypto.timingSafeEqual(x,y)}
function ensureSchema(){if(schemaPromise)return schemaPromise;schemaPromise=(async()=>{await pool.query(`ALTER TABLE device_commands ADD COLUMN IF NOT EXISTS nonce TEXT,ADD COLUMN IF NOT EXISTS server_signature TEXT,ADD COLUMN IF NOT EXISTS result_signature TEXT,ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP(3),ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`);await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_device_commands_nonce ON device_commands(nonce) WHERE nonce IS NOT NULL`);await pool.query(`CREATE TABLE IF NOT EXISTS processed_command_nonces(nonce TEXT PRIMARY KEY,"deviceId" TEXT NOT NULL,created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);})();return schemaPromise}
function envelope(row){return {id:row.id,deviceId:row.deviceId,type:row.command,status:row.status,nonce:row.nonce,expiresAt:row.expiresAt?.toISOString?.(),createdAt:row.issuedAt?.toISOString?.(),updatedAt:(row.updated_at||row.issuedAt)?.toISOString?.(),failureReason:row.failureReason||null}}

// ---- v8.2: sensitive remote commands -----------------------------------------------------------------------
// - ownership + verified-device check against the database
// - same-device rule: a device cannot lock itself / start lost mode against itself
// - fresh authentication (step-up) for lock / lost-mode commands
// - Idempotency-Key honoured atomically (per-user advisory lock) and bound to one device
// - every issued and every denied command is written to the audit trail
const {requireSensitiveAuthorization}=require('../lib/sensitive-authorization');
const {getCallingDeviceIds,isBlockedSameDeviceCommand}=require('../lib/same-device');
const {recordSecurityEvent}=require('../lib/security-audit');
const STEP_UP_COMMANDS=new Set(['REMOTE_LOCK','LOCK_DEVICE','LOST_MODE']);
const requireStepUpForSensitiveCommand=(req,res,next)=>{
  const type=String(req.body?.commandType||req.body?.command||'').toUpperCase();
  return STEP_UP_COMMANDS.has(type)?requireSensitiveAuthorization('remote_command')(req,res,next):next();
};

router.post('/devices/:deviceId/commands',requireAuth,requireStepUpForSensitiveCommand,async(req,res)=>{
  const type=String(req.body?.commandType||req.body?.command||'').toUpperCase();
  const key=String(req.header('idempotency-key')||'');
  if(!TYPES.has(type))return res.status(400).json({error:'Unsupported secure command'});
  if(key.length<16||key.length>200)return res.status(409).json({error:'A valid Idempotency-Key is required'});
  const userId=String(req.auth.userId);
  let client;
  try{
    await ensureSchema();
    const deviceResult=await pool.query(`SELECT * FROM devices WHERE id=$1 AND "userId"=$2 AND lower(COALESCE(trust_status,''))='verified'`,[req.params.deviceId,userId]);
    const device=deviceResult.rows[0];
    if(!device){
      await recordSecurityEvent(pool,{userId,action:'DEVICE_COMMAND_DENIED:NOT_OWNED_OR_UNVERIFIED',severity:'WARNING',metadata:{type,deviceId:String(req.params.deviceId).slice(0,64)}});
      return res.status(404).json({error:'Verified device was not found'});
    }
    if(isBlockedSameDeviceCommand({commandType:type,currentDeviceId:await getCallingDeviceIds(req),targetDeviceId:device.id})){
      await recordSecurityEvent(pool,{userId,deviceId:device.id,action:'DEVICE_COMMAND_DENIED:SAME_DEVICE',severity:'WARNING',metadata:{type}});
      return res.status(403).json({error:'COMMAND_BLOCKED_SAME_DEVICE',message:'Remote security commands cannot be executed against the same mobile device.'});
    }
    client=await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`secure-command:${userId}:${key}`]);
    const cached=await client.query(`SELECT * FROM device_commands WHERE "userId"=$1 AND payload->>'idempotencyKey'=$2 ORDER BY "issuedAt" DESC LIMIT 1`,[userId,key]);
    if(cached.rows[0]){
      await client.query('ROLLBACK');
      if(cached.rows[0].deviceId!==device.id||cached.rows[0].command!==type)return res.status(409).json({error:'Idempotency-Key was already used for a different request'});
      return res.status(202).json(envelope(cached.rows[0]));
    }
    const id=crypto.randomUUID(),nonce=crypto.randomUUID(),expiresAt=new Date(Date.now()+10*60*1000);
    const payload={commandId:id,deviceId:device.id,type,nonce,expiresAt:expiresAt.toISOString(),parameters:req.body?.payload||{},idempotencyKey:key};
    const signature=hmac(JSON.stringify(payload),secret('COMMAND_SIGNING_SECRET'));
    const result=await client.query(`INSERT INTO device_commands(id,"userId","deviceId",command,status,reason,payload,"expiresAt",nonce,server_signature,updated_at) VALUES($1,$2,$3,$4,'QUEUED',$5,$6::jsonb,$7,$8,$9,NOW()) RETURNING *`,[id,userId,device.id,type,String(req.body?.reason||'')||null,JSON.stringify(payload),expiresAt,nonce,signature]);
    await recordSecurityEvent(client,{userId,deviceId:device.id,commandId:id,action:`DEVICE_COMMAND_ISSUED:${type}`,severity:'CRITICAL',metadata:{type,expiresAt:expiresAt.toISOString()}},{strict:true});
    await client.query('COMMIT');
    res.status(202).json(envelope(result.rows[0]));
  }catch(error){
    if(client)await client.query('ROLLBACK').catch(()=>{});
    res.status(503).json({error:'Secure command service is not configured or unavailable'});
  }finally{
    if(client)client.release();
  }
});
router.get('/commands/:commandId',requireAuth,async(req,res)=>{try{await ensureSchema();const result=await pool.query(`SELECT * FROM device_commands WHERE id=$1 AND "userId"=$2`,[req.params.commandId,req.auth.userId]);if(!result.rows[0])return res.status(404).json({error:'Command not found'});res.json(envelope(result.rows[0]))}catch{res.status(500).json({error:'Unable to load command status'})}});
router.get('/device-agent/commands/:commandId',async(req,res)=>{try{await ensureSchema();if(!equal(hmac(String(req.params.commandId),secret('COMMAND_AGENT_FETCH_SECRET')),String(req.header('x-agent-authorization')||'')))return res.status(401).json({error:'Device agent authentication failed'});const result=await pool.query(`SELECT * FROM device_commands WHERE id=$1 AND "expiresAt">NOW()`,[req.params.commandId]);const row=result.rows[0];if(!row)return res.status(404).json({error:'Command unavailable or expired'});res.json({id:row.id,payload:row.payload,serverSignature:row.server_signature})}catch{res.status(503).json({error:'Command delivery is unavailable'})}});
router.post('/device-agent/commands/:commandId/acknowledge',async(req,res)=>{try{await ensureSchema();const row=(await pool.query(`SELECT * FROM device_commands WHERE id=$1 AND nonce=$2 AND "expiresAt">NOW()`,[req.params.commandId,String(req.body?.nonce||'')])).rows[0];if(!row)return res.status(409).json({error:'Command acknowledgement rejected'});const canonical=[row.id,row.deviceId,row.nonce,'ACKNOWLEDGED',req.body?.timestamp||''].join(':');if(Math.abs(Date.now()-Date.parse(req.body?.timestamp||''))>300000||!equal(hmac(canonical,secret('COMMAND_RESULT_SECRET')),req.body?.signature))return res.status(401).json({error:'Invalid acknowledgement signature'});const updated=(await pool.query(`UPDATE device_commands SET status='ACKNOWLEDGED',"acknowledgedAt"=NOW(),updated_at=NOW() WHERE id=$1 AND status=ANY($2) RETURNING *`,[row.id,['QUEUED','DELIVERED','SENT']])).rows[0];if(!updated)return res.status(409).json({error:'Invalid command state transition'});res.json(envelope(updated))}catch{res.status(503).json({error:'Unable to acknowledge command'})}});
router.post('/device-agent/commands/:commandId/result',async(req,res)=>{const client=await pool.connect();try{await ensureSchema();await client.query('BEGIN');const row=(await client.query(`SELECT * FROM device_commands WHERE id=$1 AND nonce=$2 FOR UPDATE`,[req.params.commandId,String(req.body?.nonce||'')])).rows[0];if(!row||!['ACKNOWLEDGED','RUNNING'].includes(row.status)){await client.query('ROLLBACK');return res.status(409).json({error:'Command result rejected'});}const canonical=JSON.stringify({commandId:row.id,deviceId:row.deviceId,nonce:row.nonce,success:req.body?.result?.success===true,executedAt:req.body?.result?.executedAt,evidence:req.body?.result?.evidence||null,failureReason:req.body?.result?.failureReason||null});if(Math.abs(Date.now()-Date.parse(req.body?.result?.executedAt||''))>10*60*1000||!equal(hmac(canonical,secret('COMMAND_RESULT_SECRET')),req.body?.signature)){await client.query('ROLLBACK');return res.status(401).json({error:'Invalid command result signature'});}const replay=await client.query(`INSERT INTO processed_command_nonces(nonce,"deviceId") VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING nonce`,[row.nonce,row.deviceId]);if(!replay.rows[0]){await client.query('ROLLBACK');return res.status(409).json({error:'Command result replay detected'});}const success=req.body.result.success===true;const updated=(await client.query(`UPDATE device_commands SET status=$2,result=$3::jsonb,result_signature=$4,"completedAt"=NOW(),verified_at=$5,"failedAt"=$6,"failureReason"=$7,updated_at=NOW() WHERE id=$1 RETURNING *`,[row.id,success?'VERIFIED':'FAILED',JSON.stringify(req.body.result),req.body.signature,success?new Date():null,success?null:new Date(),success?null:String(req.body.result.failureReason||'Device execution failed')])).rows[0];if(success&&['REMOTE_LOCK','LOCK_DEVICE','LOST_MODE'].includes(row.command))await client.query(`UPDATE devices SET status='LOCKED' WHERE id=$1`,[row.deviceId]);await client.query('COMMIT');res.json(envelope(updated))}catch{await client.query('ROLLBACK');res.status(503).json({error:'Unable to verify command result'})}finally{client.release()}});
router.post('/device-agent/command-status',(_req,res)=>res.status(410).json({error:'Unsigned status updates are disabled. Use the signed command acknowledgement and result endpoints.'}));
router.post('/device-agent/lock-status',(_req,res)=>res.status(410).json({error:'Unsigned status updates are disabled. Use the signed command result endpoint.'}));
module.exports=router;

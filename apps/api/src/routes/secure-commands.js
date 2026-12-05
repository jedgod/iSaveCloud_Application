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
const {requireRecentAuthentication}=require('../lib/recent-auth');
const {getCurrentDeviceId}=require('../lib/same-device');
const STEP_UP_COMMANDS=new Set(['REMOTE_LOCK','LOCK_DEVICE','LOST_MODE']);
const requireStepUpForSensitiveCommand=(req,res,next)=>{
  const type=String(req.body?.commandType||req.body?.command||'').toUpperCase();
  return STEP_UP_COMMANDS.has(type)?requireRecentAuthentication(req,res,next):next();
};

router.post('/devices/:deviceId/commands',requireAuth,requireStepUpForSensitiveCommand,require('../r7/router.cjs').createStepUpResolver(pool),async(req,res)=>{
  const type=String(req.body?.commandType||req.body?.command||'').toUpperCase();
  const key=String(req.header('idempotency-key')||'');
  if(!TYPES.has(type))return res.status(400).json({error:'Unsupported secure command'});
  // A lock goes to the provider the server's records say is in charge: iSaveCloud's own Android agent when it is the agent-reported Device Owner, Tenant MDM otherwise.
  let lockProvider=null;
  if(['REMOTE_LOCK','LOCK_DEVICE'].includes(type)){
    lockProvider=await require('../r7/android-lock.cjs').selectLockProvider(pool,{deviceId:req.params.deviceId,ownerId:String(req.auth.userId)}).catch(()=>({provider:'tenant_mdm',reason:'PROVIDER_CHECK_FAILED'}));
    if(lockProvider.provider!=='android_device_owner_agent')return res.status(410).json({code:'MDM_COMMAND_REQUIRED',provider:'tenant_mdm',reason:lockProvider.reason,error:'Device security actions must be submitted through the tenant MDM command center.',path:'/api/mdm/commands'});
  }
  if(type==='LOST_MODE')return res.status(410).json({code:'MDM_COMMAND_REQUIRED',provider:'tenant_mdm',error:'Device security actions must be submitted through the tenant MDM command center.',path:'/api/mdm/commands'});
  if(key.length<16||key.length>128)return res.status(409).json({error:'A valid Idempotency-Key is required'});
  // Same physical device across duplicate registrations (Lost Mode policy 3.1); R7 below repeats the exact-id check.
  if(await require('../lib/same-device').isBlockedSamePhysicalDevice(pool,{commandType:type,currentDeviceId:getCurrentDeviceId(req),targetDeviceId:req.params.deviceId}).catch(()=>false))return res.status(403).json({error:'COMMAND_BLOCKED_SAME_DEVICE',code:'SAME_DEVICE_RESTRICTED',message:'Remote security commands cannot be executed against the same mobile device.'});
  const userId=String(req.auth.userId);
  const action = lockProvider ? require('../r7/android-lock.cjs').ANDROID_LOCK : require('../security/command-policy').aliases[type];
  if (!action) return res.status(501).json({code:'COMMAND_DELIVERY_UNAVAILABLE',error:'This command has no verified device delivery implementation.'});
  try {
    const command = await require('../r7/commands.cjs').enqueue({pool,
      actor:{id:userId,suspended:Boolean(req.user.operations_suspended),deleted:Boolean(req.user.account_deleted_at),currentDeviceId:getCurrentDeviceId(req)},
      deviceId:req.params.deviceId,action,requestKey:key,stepUp:req.stepUp,payload:req.body?.payload || {}});
    // The wake-up was committed with the command (r7.command_wake_outbox): ask for a prompt pass. Before that table exists, wake directly (best effort).
    if (command.wake === 'outbox') require('../r7/wake-outbox.cjs').kickCurrent();
    else if (command.wake === 'direct') void require('../services/push-fcm').wakeDevice(userId, req.params.deviceId, 'COMMAND');
    return res.status(202).json({...require('../lib/device-command').mapAttestedCommand(command),...(lockProvider?{provider:lockProvider.provider,statusPath:`/r7/commands/${command.id}`}:{})});
  } catch(error) {
    // Same shape as every legacy route for this refusal, so existing clients keep working.
    if (error.code === 'SAME_DEVICE_RESTRICTED') return res.status(403).json({error:'COMMAND_BLOCKED_SAME_DEVICE',code:error.code,message:'Remote security commands cannot be executed against the same mobile device.'});
    return res.status(error.status || 503).json({code:error.status ? error.code : 'COMMAND_UNAVAILABLE',error:error.status ? error.message : 'Attested command delivery is unavailable.'}); }
});
router.get('/commands/:commandId',requireAuth,async(req,res)=>{
  try {
    const present = (await pool.query("SELECT to_regclass('r7.commands') AS table_name")).rows[0]?.table_name;
    if (present) {
      const command = (await pool.query('SELECT * FROM r7.commands WHERE id=$1 AND owner_id=$2',[req.params.commandId,String(req.auth.userId)])).rows[0];
      if (command) return res.json(require('../lib/device-command').mapAttestedCommand(command));
    }
    await ensureSchema();
    const result=await pool.query('SELECT * FROM device_commands WHERE id=$1 AND "userId"=$2',[req.params.commandId,req.auth.userId]);
    if(!result.rows[0])return res.status(404).json({error:'Command not found'});
    res.json(envelope(result.rows[0]));
  } catch {res.status(503).json({error:'Unable to load command status'});}
});
router.get('/device-agent/commands/:commandId',async(req,res)=>{try{await ensureSchema();if(!equal(hmac(String(req.params.commandId),secret('COMMAND_AGENT_FETCH_SECRET')),String(req.header('x-agent-authorization')||'')))return res.status(401).json({error:'Device agent authentication failed'});const result=await pool.query(`SELECT * FROM device_commands WHERE id=$1 AND "expiresAt">NOW()`,[req.params.commandId]);const row=result.rows[0];if(!row)return res.status(404).json({error:'Command unavailable or expired'});res.json({id:row.id,payload:row.payload,serverSignature:row.server_signature})}catch{res.status(503).json({error:'Command delivery is unavailable'})}});
router.post('/device-agent/commands/:commandId/acknowledge',async(req,res)=>{try{await ensureSchema();const row=(await pool.query(`SELECT * FROM device_commands WHERE id=$1 AND nonce=$2 AND "expiresAt">NOW()`,[req.params.commandId,String(req.body?.nonce||'')])).rows[0];if(!row)return res.status(409).json({error:'Command acknowledgement rejected'});const canonical=[row.id,row.deviceId,row.nonce,'ACKNOWLEDGED',req.body?.timestamp||''].join(':');if(!Number.isFinite(Date.parse(req.body?.timestamp||''))||Math.abs(Date.now()-Date.parse(req.body?.timestamp||''))>300000||!equal(hmac(canonical,secret('COMMAND_RESULT_SECRET')),req.body?.signature))return res.status(401).json({error:'Invalid acknowledgement signature'});const updated=(await pool.query(`UPDATE device_commands SET status='ACKNOWLEDGED',"acknowledgedAt"=NOW(),updated_at=NOW() WHERE id=$1 AND status=ANY($2) RETURNING *`,[row.id,['QUEUED','DELIVERED','SENT']])).rows[0];if(!updated)return res.status(409).json({error:'Invalid command state transition'});res.json(envelope(updated))}catch{res.status(503).json({error:'Unable to acknowledge command'})}});
router.post('/device-agent/commands/:commandId/result',async(req,res)=>{const client=await pool.connect();try{await ensureSchema();await client.query('BEGIN');const row=(await client.query(`SELECT * FROM device_commands WHERE id=$1 AND nonce=$2 FOR UPDATE`,[req.params.commandId,String(req.body?.nonce||'')])).rows[0];if(row&&['REMOTE_LOCK','LOCK_DEVICE','LOST_MODE'].includes(row.command)){await client.query('ROLLBACK');return res.status(410).json({code:'MDM_COMMAND_REQUIRED',error:'Lock outcomes are recorded only in the tenant MDM ledger.'});}if(!row||!['ACKNOWLEDGED','RUNNING'].includes(row.status)){await client.query('ROLLBACK');return res.status(409).json({error:'Command result rejected'});}const canonical=JSON.stringify({commandId:row.id,deviceId:row.deviceId,nonce:row.nonce,success:req.body?.result?.success===true,executedAt:req.body?.result?.executedAt,evidence:req.body?.result?.evidence||null,failureReason:req.body?.result?.failureReason||null});if(!Number.isFinite(Date.parse(req.body?.result?.executedAt||''))||Math.abs(Date.now()-Date.parse(req.body?.result?.executedAt||''))>10*60*1000||!equal(hmac(canonical,secret('COMMAND_RESULT_SECRET')),req.body?.signature)){await client.query('ROLLBACK');return res.status(401).json({error:'Invalid command result signature'});}const replay=await client.query(`INSERT INTO processed_command_nonces(nonce,"deviceId") VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING nonce`,[row.nonce,row.deviceId]);if(!replay.rows[0]){await client.query('ROLLBACK');return res.status(409).json({error:'Command result replay detected'});}const success=req.body.result.success===true;const updated=(await client.query(`UPDATE device_commands SET status=$2,result=$3::jsonb,result_signature=$4,"completedAt"=NOW(),verified_at=$5,"failedAt"=$6,"failureReason"=$7,updated_at=NOW() WHERE id=$1 RETURNING *`,[row.id,success?'VERIFIED':'FAILED',JSON.stringify(req.body.result),req.body.signature,success?new Date():null,success?null:new Date(),success?null:String(req.body.result.failureReason||'Device execution failed')])).rows[0];await client.query('COMMIT');res.json(envelope(updated))}catch{await client.query('ROLLBACK');res.status(503).json({error:'Unable to verify command result'})}finally{client.release()}});
router.post('/device-agent/command-status',(_req,res)=>res.status(410).json({error:'Unsigned status updates are disabled. Use the signed command acknowledgement and result endpoints.'}));
router.post('/device-agent/lock-status',(_req,res)=>res.status(410).json({error:'Unsigned status updates are disabled. MDM command outcomes are recorded only in the tenant MDM ledger.'}));
module.exports=router;

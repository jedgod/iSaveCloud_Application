'use strict';
const crypto=require('node:crypto');
const {hash,canonical,verifyP256}=require('./crypto.cjs');
const {createProviderVerifiers}=require('./providers.cjs');
const fail=(status,code)=>Object.assign(new Error(code),{status,code});
const safe=(fn)=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
function createR6Router({express,pool,requireUser,assertOwnership,providerVerifiers,expectedAppIds}){
 if(!express||!pool||!requireUser||!assertOwnership)throw new Error('R6 dependencies required');
 const router=express.Router();
 const providers=providerVerifiers||createProviderVerifiers();
 router.use(requireUser);
 router.post('/challenge',express.json({limit:'8kb'}),safe(async(req,res)=>{
  const {deviceId}=req.body||{}; if(typeof deviceId!=='string'||deviceId.length>128)throw fail(400,'BAD_DEVICE');
  await assertOwnership(req.user.id,deviceId);
  const nonce=crypto.randomBytes(32).toString('base64url');
  await pool.query(`INSERT INTO r6_challenges(nonce_hash,user_id,device_id,purpose,expires_at)
     VALUES($1,$2,$3,'enroll',now()+interval '5 minutes')`,[hash(nonce),String(req.user.id),deviceId]);
  res.json({challenge:nonce,expiresInSeconds:300});
 }));
 router.post('/enroll',express.json({limit:'32kb'}),safe(async(req,res)=>{
  const b=req.body||{};
  if(!['android','ios'].includes(b.platform)||typeof b.deviceId!=='string'||
     typeof b.challenge!=='string'||typeof b.publicKeyPem!=='string'||b.publicKeyPem.length>4096||
     typeof b.evidence!=='string'||b.evidence.length>16384)throw fail(400,'BAD_ENROLLMENT');
  await assertOwnership(req.user.id,b.deviceId);
  let key;try{key=crypto.createPublicKey(b.publicKeyPem);}catch{throw fail(400,'BAD_KEY');}
  if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw fail(400,'BAD_KEY');
  const fingerprint=hash(key.export({type:'spki',format:'der'}));
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   const c=await client.query(`SELECT id FROM r6_challenges WHERE nonce_hash=$1 AND user_id=$2 AND device_id=$3
      AND purpose='enroll' AND consumed_at IS NULL AND expires_at>now() FOR UPDATE`,
      [hash(b.challenge),String(req.user.id),b.deviceId]);
   if(c.rowCount!==1)throw fail(403,'CHALLENGE_INVALID');
   const verified=await providers.verify({platform:b.platform,challenge:b.challenge,deviceId:b.deviceId,
      publicKeyPem:b.publicKeyPem,keyFingerprint:fingerprint,evidence:b.evidence,
      expectedAppId:expectedAppIds?.[b.platform]});
   const existing=await client.query(`SELECT id FROM r6_device_keys WHERE device_id=$1 AND status='active' FOR UPDATE`,[b.deviceId]);
   if(existing.rowCount)throw fail(409,'KEY_ALREADY_ENROLLED');
   const inserted=await client.query(`INSERT INTO r6_device_keys(user_id,device_id,platform,public_key_pem,key_fingerprint,provider_key_id,attestation_evidence_hash)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[String(req.user.id),b.deviceId,b.platform,b.publicKeyPem,fingerprint,verified.providerKeyId||null,verified.evidenceHash]);
   await client.query('UPDATE r6_challenges SET consumed_at=now() WHERE id=$1',[c.rows[0].id]);
   await client.query(`INSERT INTO r6_audit(user_id,device_id,action,outcome) VALUES($1,$2,'enroll','accepted')`,[String(req.user.id),b.deviceId]);
   await client.query('COMMIT');res.status(201).json({keyId:inserted.rows[0].id,status:'enrolled'});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }));
 // Middleware must be mounted on EVERY device-agent endpoint, not just this router.
 async function signedAgent(req,res,next){
  const keyId=req.get('x-r6-key-id'),nonce=req.get('x-r6-nonce'),ts=req.get('x-r6-timestamp'),sig=req.get('x-r6-signature');
  const deviceId=req.params.deviceId||req.get('x-r6-device-id');
  if(!keyId||!nonce||!ts||!sig||!deviceId||nonce.length>128) return next(fail(401,'DEVICE_SIGNATURE_REQUIRED'));
  const epoch=Number(ts);if(!Number.isSafeInteger(epoch)||Math.abs(Date.now()-epoch)>60000)return next(fail(401,'DEVICE_SIGNATURE_EXPIRED'));
  const client=await pool.connect();
  try{
   await assertOwnership(req.user.id,deviceId);
   const record=await client.query(`SELECT id,public_key_pem FROM r6_device_keys WHERE id=$1 AND user_id=$2 AND device_id=$3 AND status='active'`,[keyId,String(req.user.id),deviceId]);
   if(record.rowCount!==1)throw fail(403,'DEVICE_NOT_ENROLLED');
   // Require rawBody captured before JSON parsing; never reserialize parsed JSON.
   if(!Buffer.isBuffer(req.rawBody))throw fail(503,'RAW_BODY_CAPTURE_REQUIRED');
   const msg=canonical({method:req.method,path:req.originalUrl.split('?')[0],deviceId,nonce,timestamp:epoch,body:req.rawBody});
   if(!verifyP256(record.rows[0].public_key_pem,msg,sig))throw fail(403,'BAD_DEVICE_SIGNATURE');
   await client.query(`INSERT INTO r6_request_nonces(key_id,nonce_hash) VALUES($1,$2)`,[keyId,hash(nonce)]).catch(e=>{
      if(e.code==='23505')throw fail(409,'REPLAY_DETECTED');throw e;
   });
   req.r6Device={deviceId,keyId};next();
  }catch(e){next(e);}finally{client.release();}
 }
 return {router,signedAgent};
}
module.exports={createR6Router};

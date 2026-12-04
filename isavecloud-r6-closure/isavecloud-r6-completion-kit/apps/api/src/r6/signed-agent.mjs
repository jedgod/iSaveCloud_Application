import {canonicalRequest,verifyDeviceSignature} from './canonical.mjs';
export function signedAgent({db,externalPathForRequest,verifyOwnership}) {
 return async (req,res,next)=>{
  const userId=req.user?.id||req.user?.sub, deviceId=req.header('x-r6-device-id');
  const nonce=req.header('x-r6-nonce'),ts=Number(req.header('x-r6-timestamp'));
  const sig=req.header('x-r6-signature');
  if(!userId||!deviceId||!nonce||!sig||!Number.isSafeInteger(ts)||Math.abs(Date.now()-ts)>60000)
   return res.status(401).json({code:'DEVICE_SIGNATURE_REQUIRED'});
  const client=await db.connect();
  try {
   await client.query('BEGIN');
   const {rows}=await client.query('SELECT * FROM r6_device_credentials WHERE device_id=$1 FOR UPDATE',[deviceId]);
   const cred=rows[0];
   if(!cred||cred.revoked_at||cred.user_id!==userId||!await verifyOwnership(userId,deviceId,client)) throw new Error('unauthorized');
   // req.rawBody must be captured before JSON parsing; do not reserialize req.body.
   if(!Buffer.isBuffer(req.rawBody)) throw new Error('raw body unavailable');
   const externalPath=externalPathForRequest(req);
   const canonical=canonicalRequest({method:req.method,externalPath,body:req.rawBody,deviceId,nonce,timestamp:ts});
   if(!verifyDeviceSignature({publicKeyPem:cred.public_key_pem,signatureBase64:sig,canonical})) throw new Error('bad signature');
   const inserted=await client.query(`INSERT INTO r6_request_nonces(device_id,nonce) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING nonce`,[deviceId,nonce]);
   if(!inserted.rowCount) throw new Error('replay');
   await client.query('COMMIT'); req.verifiedDeviceId=deviceId; next();
  } catch {await client.query('ROLLBACK');res.status(403).json({code:'DEVICE_VERIFICATION_FAILED'});}
  finally {client.release();}
 };
}

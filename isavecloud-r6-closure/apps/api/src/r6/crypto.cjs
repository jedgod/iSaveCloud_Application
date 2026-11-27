'use strict';
const crypto=require('node:crypto');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const b64url=v=>Buffer.from(v,'base64url');
function canonical({method,path,deviceId,nonce,timestamp,body}) {
  const bodyBytes=Buffer.isBuffer(body)?body:Buffer.from(body||'');
  return ['R6-V1',String(method).toUpperCase(),path,deviceId,String(timestamp),nonce,hash(bodyBytes)].join('\n');
}
function verifyP256(publicKeyPem,message,signature){
  try {
    const key=crypto.createPublicKey(publicKeyPem);
    if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1') return false;
    const sig=b64url(signature);
    if(sig.length<64||sig.length>80)return false;
    return crypto.verify('sha256',Buffer.from(message),key,sig);
  } catch{return false;}
}
module.exports={hash,canonical,verifyP256};

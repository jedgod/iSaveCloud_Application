import {createHash,createPublicKey,verify,timingSafeEqual} from 'node:crypto';
export function canonicalRequest({method,externalPath,body,deviceId,nonce,timestamp}) {
 if(!externalPath?.startsWith('/') || externalPath.includes('#')) throw new Error('invalid external path');
 const digest=createHash('sha256').update(body).digest('hex');
 return [method.toUpperCase(),externalPath,digest,deviceId,nonce,String(timestamp)].join('\n');
}
export function verifyDeviceSignature({publicKeyPem,signatureBase64,canonical}) {
 try { const key=createPublicKey(publicKeyPem); if(key.asymmetricKeyType!=='ec') return false;
 return verify('sha256',Buffer.from(canonical),key,Buffer.from(signatureBase64,'base64')); }
 catch {return false;}
}
// Only trust a path recorded by the application *before* proxy rewriting, via a fixed route mapping.
export function externalPathFromRoute(req, routeMap) {
 const routeKey=`${req.method.toUpperCase()} ${req.route?.path}`;
 const path=routeMap[routeKey];
 if(!path) throw new Error('unmapped signed route');
 return path; // dynamic IDs must be included in a separately authenticated signed field
}

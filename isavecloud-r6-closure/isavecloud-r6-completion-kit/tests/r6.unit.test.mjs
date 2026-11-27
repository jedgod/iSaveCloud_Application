import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {canonicalRequest,verifyDeviceSignature} from '../apps/api/src/r6/canonical.mjs';
import {requireConfig} from '../apps/api/src/r6/config.mjs';
import {createAppleVerifier} from '../apps/api/src/r6/apple-verifier.mjs';
test('canonical request signature and tampering',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const canonical=canonicalRequest({method:'POST',externalPath:'/api/device-agent/heartbeat',body:Buffer.from('{}'),deviceId:'d1',nonce:'n1',timestamp:123});
 const signatureBase64=sign('sha256',Buffer.from(canonical),privateKey).toString('base64');
 const publicKeyPem=publicKey.export({format:'pem',type:'spki'});
 assert.equal(verifyDeviceSignature({publicKeyPem,signatureBase64,canonical}),true);
 assert.equal(verifyDeviceSignature({publicKeyPem,signatureBase64,canonical:canonical+'x'}),false);
});
test('missing config fails closed',()=>assert.throws(()=>requireConfig({}),/missing/));
test('missing audited Apple verifier fails closed',()=>assert.throws(()=>createAppleVerifier(null),/required/));

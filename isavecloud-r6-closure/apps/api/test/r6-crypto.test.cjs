'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');
const {canonical,verifyP256}=require('../src/r6/crypto.cjs');
test('valid P256 signature accepted; changed body rejected',()=>{
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const pub=publicKey.export({format:'pem',type:'spki'});
 const args={method:'POST',path:'/device-agent/heartbeat',deviceId:'d1',nonce:'n1',timestamp:123,body:Buffer.from('{"ok":true}')};
 const sig=crypto.sign('sha256',Buffer.from(canonical(args)),privateKey).toString('base64url');
 assert.equal(verifyP256(pub,canonical(args),sig),true);
 assert.equal(verifyP256(pub,canonical({...args,body:Buffer.from('{"ok":false}')}),sig),false);
});
test('rejects non-EC keys',()=>{
 const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const msg='test';const sig=crypto.sign('sha256',Buffer.from(msg),privateKey).toString('base64url');
 assert.equal(verifyP256(publicKey.export({format:'pem',type:'spki'}),msg,sig),false);
});

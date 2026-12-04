'use strict';
// Local preparation only. Does not contact a service, provision an account, or reuse any development/production credential.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const directory=path.resolve(__dirname,'../infrastructure/staging/.secrets');
const environment=path.resolve(directory,'staging.env');
const privateFile=path.join(directory,'r7-checkpoint-private.pem'),publicFile=path.join(directory,'r7-checkpoint-public.pem');
for(const file of [environment,privateFile,publicFile])if(fs.existsSync(file))throw new Error('Staging credentials already exist; refusing to overwrite or silently rotate them.');
fs.mkdirSync(directory,{recursive:true,mode:0o700});
const token=()=>crypto.randomBytes(32).toString('hex'),key=()=>crypto.randomBytes(32).toString('base64');
const secrets={STAGING_DB_PASSWORD:token(),STAGING_REDIS_PASSWORD:token(),STAGING_JWT_SECRET:token(),STAGING_REFRESH_PEPPER:token(),
  STAGING_MFA_KEY:key(),STAGING_DEVICE_ID_KEY:key(),STAGING_DEVICE_ID_HMAC_KEY:token(),STAGING_OUTBOX_KEY:key(),STAGING_REPORT_SIGNING_KEY:token()};
fs.writeFileSync(environment,Object.entries(secrets).map(([name,value])=>`${name}=${value}`).join('\n')+'\n',{flag:'wx',mode:0o600});
const pair=crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(privateFile,pair.privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600});
fs.writeFileSync(publicFile,pair.publicKey.export({format:'pem',type:'spki'}),{flag:'wx',mode:0o600});
console.log('Independent local staging credentials and audit-signing keys prepared in the ignored .secrets directory. Values are not printed. No services were started.');

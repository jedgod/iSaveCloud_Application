export const ACTIONS=new Set(['REQUEST_LOCATION','ENABLE_LOST_MODE','STOP_LOST_MODE','LOCK_DEVICE']);
export function evaluate({actor,device,action,stepUp,disputed=false,now=Date.now()}){
 if(!actor?.id||!device||device.owner_id!==actor.id)return {allow:false,code:'OWNER_REQUIRED'};
 if(actor.suspended||actor.deleted)return {allow:false,code:'ACCOUNT_RESTRICTED'};
 if(!ACTIONS.has(action))return {allow:false,code:'ACTION_UNSUPPORTED'};
 if(disputed)return {allow:false,code:'OWNERSHIP_DISPUTED'};
 if(device.state!=='verified'||!device.r6_key_id)return {allow:false,code:'ATTESTATION_REQUIRED'};
 if(!device.attested_at||now-new Date(device.attested_at).getTime()>24*60*60*1000)return {allow:false,code:'ATTESTATION_STALE'};
 if(action==='LOCK_DEVICE'||action==='ENABLE_LOST_MODE'||action==='STOP_LOST_MODE'){
  if(!stepUp?.verifiedAt||now-new Date(stepUp.verifiedAt).getTime()>5*60*1000||stepUp.method==='password-only')return {allow:false,code:'MFA_STEP_UP_REQUIRED'};
 }
 if(actor.currentDeviceId===device.device_id&&['LOCK_DEVICE','ENABLE_LOST_MODE'].includes(action))return {allow:false,code:'SAME_DEVICE_RESTRICTED'};
 if(device.risk_score>=80&&action!=='REQUEST_LOCATION')return {allow:false,code:'HIGH_RISK_REVIEW'};
 return {allow:true,code:'ALLOW'};
}

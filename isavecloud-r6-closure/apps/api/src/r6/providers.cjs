'use strict';
// Deliberately fail closed. Platform verifier adapters must be wired to trusted
// Google Play Integrity decode API / Apple App Attest verification before rollout.
// NEVER trust decoded client JSON, self-declared integrity, or an unverified JWT.
function createProviderVerifiers({android,ios}={}){
 return {
  async verify(input){
   const adapter=input.platform==='android'?android:input.platform==='ios'?ios:null;
   if(typeof adapter!=='function')throw Object.assign(new Error('Attestation verifier unavailable'),{status:503,code:'ATTESTATION_UNAVAILABLE'});
   const result=await adapter(input);
   if(!result||result.verified!==true||result.challenge!==input.challenge||
      result.deviceId!==input.deviceId||result.appId!==input.expectedAppId||
      result.keyFingerprint!==input.keyFingerprint||!result.evidenceHash)
      throw Object.assign(new Error('Attestation rejected'),{status:403,code:'ATTESTATION_REJECTED'});
   return result;
  }
 };
}
module.exports={createProviderVerifiers};

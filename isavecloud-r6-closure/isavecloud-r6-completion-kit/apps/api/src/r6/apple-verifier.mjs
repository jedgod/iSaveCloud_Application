// Adapter must verify Apple's attestation chain and assertions using an audited library.
// Do not accept unverified client key IDs or PEMs. Intentionally fail closed.
export function createAppleVerifier(verifiedAdapter) {
 if(!verifiedAdapter || typeof verifiedAdapter.verifyAttestation!=='function' || typeof verifiedAdapter.verifyAssertion!=='function')
  throw new Error('audited Apple App Attest verifier required');
 return {
  async enroll(args) {
   const v=await verifiedAdapter.verifyAttestation(args);
   if(!v?.verified || !v.publicKeyPem || !Number.isSafeInteger(v.counter)) throw new Error('invalid Apple attestation');
   return v;
  },
  async assert(args) {
   const v=await verifiedAdapter.verifyAssertion(args);
   if(!v?.verified || !Number.isSafeInteger(v.counter) || v.counter<=args.previousCounter) throw new Error('invalid or replayed Apple assertion');
   return v;
  }
 };
}

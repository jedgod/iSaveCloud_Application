import {describe,it,expect} from 'vitest';
import {recoveryDecision} from '../src/v5-recovery.js';
import {resolveEntitlement,catalogHash} from '../src/v3-catalog.js';
describe('v3-v7 security policy',()=>{
 it('rejects unknown entitlement',()=>expect(()=>resolveEntitlement('premium','root.admin')).toThrow());
 it('pins catalog fingerprint',()=>expect(catalogHash).toMatch(/^[a-f0-9]{64}$/));
 const baseline={isSameDevice:false,deviceOwned:true,strongAuth:true,explicitConsent:true,platformSupported:true,subscriptionActive:true};
 it('protects evidence access on expired plans',()=>expect(recoveryDecision({...baseline,action:'view_evidence',subscriptionActive:false}).allowed).toBe(true));
 it('rejects remote wipe on same device',()=>expect(recoveryDecision({...baseline,action:'remote_wipe',isSameDevice:true}).allowed).toBe(false));
 it('requires step-up for lost mode',()=>expect(recoveryDecision({...baseline,action:'lost_mode',strongAuth:false}).reason).toBe('STEP_UP_REQUIRED'));
 it('requires explicit consent for remote lock',()=>expect(recoveryDecision({...baseline,action:'remote_lock',explicitConsent:false}).reason).toBe('CONSENT_REQUIRED'));
 it('rejects unowned devices',()=>expect(recoveryDecision({...baseline,action:'locate',deviceOwned:false}).allowed).toBe(false));
});

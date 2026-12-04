import {describe,it,expect} from 'vitest';
import crypto from 'node:crypto';
import {verifyStripeSignature} from '../src/billing.js';
import {effectiveEntitlement} from '../src/lifecycle.js';
describe('billing verification',()=>{
 const secret='whsec_test';const payload=Buffer.from('{"id":"evt_123"}');const now=1800000000;
 const header=(t:number,b:Buffer)=>`t=${t},v1=${crypto.createHmac('sha256',secret).update(`${t}.`).update(b).digest('hex')}`;
 it('accepts exact signed raw payload',()=>expect(verifyStripeSignature(payload,header(now,payload),secret,now)).toBe(true));
 it('rejects altered payload',()=>expect(verifyStripeSignature(Buffer.from('x'),header(now,payload),secret,now)).toBe(false));
 it('rejects replay outside tolerance',()=>expect(verifyStripeSignature(payload,header(now-301,payload),secret,now)).toBe(false));
 it('rejects malformed signatures',()=>expect(verifyStripeSignature(payload,'t=1800000000,v1=xx',secret,now)).toBe(false));
});
describe('lifecycle',()=>{
 it('fails closed for expired and suspended',()=>{expect(effectiveEntitlement('premium','active',new Date('2020-01-01'),'devices.register')).toBe(0);expect(effectiveEntitlement('premium','suspended',null,'devices.register')).toBe(0);});
 it('returns approved active plan limits',()=>expect(effectiveEntitlement('free','active',null,'devices.register')).toBe(2));
});

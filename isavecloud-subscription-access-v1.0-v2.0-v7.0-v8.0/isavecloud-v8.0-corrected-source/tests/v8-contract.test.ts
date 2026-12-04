import { describe,expect,it,vi } from 'vitest';
import { sessionMiddleware,verifiedIdentity } from '../src/v8/middleware.js';
import { verifyStripeSignature } from '../src/billing.js';
import crypto from 'node:crypto';
describe('v8 session and signature boundaries',()=>{
 it('rejects missing bearer token',async()=>{const response={status:vi.fn().mockReturnThis(),json:vi.fn()} as any;await sessionMiddleware(async()=>null)({headers:{},header:()=>undefined} as any,response,vi.fn());expect(response.status).toHaveBeenCalledWith(401)});
 it('rejects unresolved identity',async()=>{const response={status:vi.fn().mockReturnThis(),json:vi.fn()} as any;await sessionMiddleware(async()=>null)({header:()=> 'Bearer invalid'} as any,response,vi.fn());expect(response.status).toHaveBeenCalledWith(401)});
 it('rejects forged stripe signature',()=>{expect(verifyStripeSignature(Buffer.from('{}'),'t=100,v1='+ '0'.repeat(64),'secret',100)).toBe(false)});
 it('accepts authentic stripe signature within time tolerance',()=>{const raw=Buffer.from('{}');const sig=crypto.createHmac('sha256','secret').update('100.').update(raw).digest('hex');expect(verifyStripeSignature(raw,`t=100,v1=${sig}`,'secret',100)).toBe(true)});
});

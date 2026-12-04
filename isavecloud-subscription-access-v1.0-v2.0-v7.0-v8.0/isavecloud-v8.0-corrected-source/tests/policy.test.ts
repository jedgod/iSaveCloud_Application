import {describe,it,expect} from 'vitest';
import {entitlement} from '../src/policy.js';
describe('policy',()=>{it('denies free AI',()=>expect(entitlement('free','ai.recovery')).toBe(0));it('allows enterprise unlimited devices',()=>expect(entitlement('enterprise','devices.register')).toBeNull());});

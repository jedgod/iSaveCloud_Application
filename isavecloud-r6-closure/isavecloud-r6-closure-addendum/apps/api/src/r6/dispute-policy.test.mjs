import test from 'node:test';import assert from 'node:assert/strict';import {validateDisputeTransition,requireNoOwnershipTransferOnDecision} from './dispute-policy.mjs';
const valid={from:'OPEN',to:'UNDER_REVIEW',reason:'Sufficient evidence for independent review',actorId:'staff1',ownerId:'user1'};
test('valid transition',()=>assert.equal(validateDisputeTransition(valid).to,'UNDER_REVIEW'));
test('reject self review',()=>assert.throws(()=>validateDisputeTransition({...valid,actorId:'user1'})));
test('reject invalid transition',()=>assert.throws(()=>validateDisputeTransition({...valid,to:'RESOLVED'})));
test('reject short reason',()=>assert.throws(()=>validateDisputeTransition({...valid,reason:'ok'})));
test('reject automatic ownership transfer',()=>assert.throws(()=>requireNoOwnershipTransferOnDecision({transferOwnership:true})));

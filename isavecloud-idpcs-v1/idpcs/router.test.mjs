import {test} from 'node:test';import assert from 'node:assert/strict';import {validateSettings,score} from './router.mjs';
test('valid settings',()=>assert.deepEqual(validateSettings({monitoring:true,offlineMinutes:30}),{monitoring:true,offlineMinutes:30}));
test('unknown settings rejected',()=>assert.throws(()=>validateSettings({wipe:true}))); 
test('prototype keys rejected',()=>assert.throws(()=>validateSettings(JSON.parse('{"__proto__":true}'))));
test('invalid intervals rejected',()=>assert.throws(()=>validateSettings({offlineMinutes:2}))); 
test('unknown score',()=>assert.equal(score({}),null));
test('verified score',()=>assert.equal(score(Object.fromEntries(Object.entries({deviceSettings:40,securityFeatures:30,userActions:18,updateStatus:8}).map(([k,points])=>[k,{points,verified:true,fresh:true}]))),96));

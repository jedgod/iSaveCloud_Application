import test from 'node:test';import assert from 'node:assert/strict';import {matchDevice,fallback,normalize} from '../api/match.mjs';
test('normalize',()=>assert.equal(normalize(' SAMSUNG  '),'samsung'));
test('unknown category safe',()=>assert.equal(fallback('../x').assetKey,'unknown.svg'));
test('no identity',async()=>assert.equal((await matchDevice(null,{category:'iphone'})).kind,'generic'));
test('exact model',async()=>{const db={query:async(q,p)=>{assert.deepEqual(p,['apple','iphone17,2','']);return {rows:[{id:1,asset_key:'phone.webp',color:''}]}}};assert.equal((await matchDevice(db,{manufacturer:'Apple',model:'iPhone17,2'})).kind,'model')});
test('missing approved asset',async()=>assert.equal((await matchDevice({query:async()=>({rows:[{category:'android'}]})},{manufacturer:'a',model:'b'})).assetKey,'android.svg'));

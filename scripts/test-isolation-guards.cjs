'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {createRequire}=require('node:module');
const requireApi=createRequire(path.resolve(__dirname,'../apps/api/package.json'));
const express=requireApi('express'),request=requireApi('supertest');
test('mutating runtime smoke refuses default developer endpoints before making requests',()=>{
  const env={...process.env};delete env.ISAVECLOUD_DISPOSABLE_TARGET_CONFIRMED;delete env.API_BASE;delete env.WEB_BASE;
  const child=spawnSync(process.execPath,[path.resolve(__dirname,'smoke-runtime.mjs')],{env,encoding:'utf8',timeout:10000});
  assert.equal(child.status,2);assert.match(child.stderr,/Refused/);
});
test('test-mode application pool rejects a development target before connecting',()=>{
  const code=`const {pool}=require('./apps/api/src/db');pool.query('SELECT 1').then(()=>process.exitCode=1).catch(e=>{if(!e.message.includes('Refused test connection'))process.exitCode=2;}).finally(()=>pool.end());`;
  const child=spawnSync(process.execPath,['-e',code],{cwd:path.resolve(__dirname,'..'),env:{...process.env,NODE_ENV:'test',DATABASE_URL:'postgresql://unused:unused@127.0.0.1:1/development'},encoding:'utf8',timeout:10000});
  assert.equal(child.status,0,child.stderr);
});
test('disposable-instance proof cannot be served in production',async()=>{
  const previous=process.env.NODE_ENV,old=process.env.ISAVECLOUD_TEST_INSTANCE_ID;
  process.env.NODE_ENV='production';process.env.ISAVECLOUD_TEST_INSTANCE_ID='a'.repeat(32);
  let touched=false;
  try {
    const app=express();app.use(require('../apps/api/src/routes/health').createHealthRouter({pool:{query:async()=>{touched=true;return{rows:[{name:'safe_test_deadbeef'}]};}}}));
    assert.equal((await request(app).get('/health/test-target').set('X-ISave-Test-Instance','a'.repeat(32))).status,404);
    assert.equal(touched,false);
  } finally {if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;if(old===undefined)delete process.env.ISAVECLOUD_TEST_INSTANCE_ID;else process.env.ISAVECLOUD_TEST_INSTANCE_ID=old;}
});
test('strict production attestation cannot be overridden',()=>{
  const previous=process.env.NODE_ENV,old=process.env.COMMAND_POLICY_REQUIRE_ATTESTATION;
  try {
    process.env.NODE_ENV='production';process.env.COMMAND_POLICY_REQUIRE_ATTESTATION='false';
    assert.equal(require('../apps/api/src/security/command-policy').requireAttestation(),true);
    assert.ok(require('../apps/api/src/security/production-config').productionConfigProblems(process.env).some(p=>p.includes('COMMAND_POLICY_REQUIRE_ATTESTATION')));
  }finally {if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;if(old===undefined)delete process.env.COMMAND_POLICY_REQUIRE_ATTESTATION;else process.env.COMMAND_POLICY_REQUIRE_ATTESTATION=old;}
});

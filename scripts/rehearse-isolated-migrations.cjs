'use strict';
// Bootstrap and reapply additive R6/R7 migrations only in a newly created validation scratch database.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const secrets=require('dotenv').parse(fs.readFileSync(path.join(root,'infrastructure/staging/.secrets/staging.env')));
process.env.NODE_ENV='test';process.env.RUN_DB_TESTS='1';
process.env.TEST_DATABASE_URL=`postgresql://isave_validation:${encodeURIComponent(secrets.STAGING_DB_PASSWORD)}@127.0.0.1:15432/isavecloud_validation_test`;
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
(async()=>{let pool;try{
 await require('../apps/api/test/helpers/scratch-global-setup')();
 pool=new(require('pg').Pool)({connectionString:globalThis.__SCRATCH__.url,connectionTimeoutMillis:5000,statement_timeout:30000});
 const fingerprint=async()=>crypto.createHash('sha256').update(JSON.stringify((await pool.query("SELECT table_schema,table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema IN ('public','r7') ORDER BY 1,2,ordinal_position")).rows)).digest('hex');
 const before=await fingerprint();
 const names=['20261123_r6_device_attestation.sql','20261125_r6_rate_limits.sql','20261124_r7_zero_trust.sql','20261125_r7_audit_checkpoints.sql','20261124_assessment_hardening.sql'];
 for(const name of names)await pool.query(fs.readFileSync(path.join(root,'apps/api/db/migrations',name),'utf8'));
 assert.equal(await fingerprint(),before);
 await pool.query('BEGIN');await pool.query('CREATE TABLE public.rollback_probe(id integer)');await pool.query('ROLLBACK');
 assert.equal((await pool.query("SELECT to_regclass('public.rollback_probe') value")).rows[0].value,null);
 console.log(JSON.stringify({result:'PASS',additiveMigrationsReapplied:names.length,columnFingerprint:before,transactionRollback:true,productionTouched:false,limits:'Column fingerprint and transaction rollback only; prior-image compatibility and backup restore remain unverified.'}));
 }finally{if(pool)await pool.end();await require('../apps/api/test/helpers/scratch-global-teardown')();}})().catch(()=>{console.error('FAIL isolated migration rehearsal; credentials withheld');process.exitCode=1;});

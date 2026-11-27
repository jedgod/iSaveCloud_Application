'use strict';
const fs=require('node:fs'),{Client}=require('pg');
const config=require('dotenv').parse(fs.readFileSync(require('node:path').resolve(__dirname,'../apps/api/.env.test')));
const url=new URL(config.TEST_DATABASE_URL||'');
if(!/test/i.test(url.pathname))throw new Error('Dedicated test database required');
const c=new Client({connectionString:url.toString(),connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on -c statement_timeout=5000',application_name:'isavecloud_test_diagnostics_read_only'});
(async()=>{try{await c.connect();const result=await c.query(`SELECT pid,datname,state,wait_event_type,wait_event,pg_blocking_pids(pid) AS blockers,extract(epoch from now()-query_start)::int AS query_age_seconds,query FROM pg_stat_activity WHERE datname LIKE 'isavecloud_existing_suites_test_%'`);
console.log(JSON.stringify(result.rows.map(row=>({...row,query:row.query.replace(/'(?:[^']|'')*'/g,"'<redacted>'").slice(0,200)})),null,2));}finally{await c.end();}})().catch(()=>{console.error('Read-only test diagnostics unavailable');process.exitCode=1;});

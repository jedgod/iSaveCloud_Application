'use strict';
// Deliberately imports no application module: route/schema bootstrapping can write to a database.
const fs = require('node:fs');
const {createRequire} = require('node:module');
const path = require('node:path');
const requireApi = createRequire(path.resolve(__dirname,'../apps/api/package.json'));
const dotenv = requireApi('dotenv');
const {Client} = requireApi('pg');
function argsOf(args) {const out={};for(let i=0;i<args.length;i+=2){if(!args[i].startsWith('--')||!args[i+1])throw new Error('Use named argument/value pairs');out[args[i].slice(2)]=args[i+1];}return out;}
async function main() {
  const args=argsOf(process.argv.slice(2));
  for(const key of ['env-file','expected-database','from','to'])if(!args[key])throw new Error(`Missing --${key}`);
  const from=new Date(args.from),to=new Date(args.to);
  if(!Number.isFinite(+from)||!Number.isFinite(+to)||to<=from||to-from>7*86400000)throw new Error('Audit window must be valid and at most seven days');
  const config=dotenv.parse(fs.readFileSync(path.resolve(args['env-file'])));
  let connection;
  if(config.DATABASE_URL) {
    const url=new URL(config.DATABASE_URL);
    if(decodeURIComponent(url.pathname.slice(1))!==args['expected-database'])throw new Error('Configured database does not match the explicitly expected database');
    connection={connectionString:config.DATABASE_URL};
  } else {
    if(!config.PGHOST||!config.PGDATABASE||!config.PGUSER)throw new Error('Explicit PGHOST, PGDATABASE and PGUSER are required; no default target is permitted');
    if(config.PGDATABASE!==args['expected-database'])throw new Error('Configured database does not match the explicitly expected database');
    connection={host:config.PGHOST,port:Number(config.PGPORT||5432),database:config.PGDATABASE,user:config.PGUSER,password:config.PGPASSWORD};
  }
  const client=new Client({...connection,application_name:'isavecloud_read_only_incident_audit',connectionTimeoutMillis:5000,
    options:'-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000'});
  const results={readOnly:true,window:{from:from.toISOString(),to:to.toISOString()},accountFiltered:Boolean(args.account),observations:[],limitations:[]};
  const emit = () => {
    const text=JSON.stringify(results,null,2);
    if(args.output) {
      const root=path.resolve(__dirname,'..'),output=path.resolve(args.output);
      if(!output.startsWith(root+path.sep))throw new Error('Audit output must stay in the workspace');
      fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,text+'\n',{encoding:'utf8'});
    }
    console.log(text);
  };
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const identity=(await client.query('SELECT current_database() AS database, current_setting(\'transaction_read_only\') AS readonly')).rows[0];
    if(identity.database!==args['expected-database']||identity.readonly!=='on')throw new Error('Read-only target verification failed');
    results.target={database:identity.database,verifiedReadOnly:true};
    const tables=(await client.query(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])`,[['device_audit_logs','auth_sessions','auth_risk_assessments','users']])).rows;
    const columns=table=>new Set(tables.filter(r=>r.table_name===table).map(r=>r.column_name));
    let userId=null;
    if(args.account) {
      const account=(await client.query('SELECT id FROM users WHERE lower(email)=lower($1)',[args.account])).rows[0];
      if(!account){results.limitations.push('Named account was not found; no account-specific conclusion is possible');return emit();}
      userId=String(account.id);
    }
    for(const spec of [{table:'device_audit_logs',time:['createdAt','created_at'],owner:['userId','user_id'],group:'action'},
      {table:'auth_sessions',time:['created_at','createdAt'],owner:['userId','user_id'],group:null},
      {table:'auth_risk_assessments',time:['created_at','createdAt'],owner:['user_id','userId'],group:'decision'}]) {
      const available=columns(spec.table),time=spec.time.find(c=>available.has(c)),owner=spec.owner.find(c=>available.has(c));
      if(!time||(userId&&!owner)||(spec.group&&!available.has(spec.group))){results.limitations.push(`${spec.table}: required audit columns unavailable`);continue;}
      // Identifiers come exclusively from the fixed allowlist above; values are bound parameters.
      const filter=`"${time}">=$1 AND "${time}"<$2${userId?` AND "${owner}"::text=$3`:''}`;
      const grouping=spec.group?`"${spec.group}"::text AS category,`:'';
      const sql=`SELECT ${grouping}count(*)::int AS count FROM "${spec.table}" WHERE ${filter}${spec.group?` GROUP BY "${spec.group}" ORDER BY count(*) DESC`:''}`;
      const rows=(await client.query(sql,userId?[from,to,userId]:[from,to])).rows;
      results.observations.push({source:spec.table,scope:userId?'named account':'all accounts, aggregate counts only',counts:rows});
    }
    results.limitations.push('Audit presence does not establish that every request was audited. Absence is not proof of no changes.',
      'Without a confirmed incident account and time window, unrelated activity cannot be attributed to the accidental test.');
    await client.query('ROLLBACK');
    emit();
  } finally {await client.query('ROLLBACK').catch(()=>{});await client.end();}
}
main().catch(error=>{console.error(`Read-only audit failed (${error.code||'validation/connection error'}). No application routes or mutations were invoked.`);process.exitCode=1;});

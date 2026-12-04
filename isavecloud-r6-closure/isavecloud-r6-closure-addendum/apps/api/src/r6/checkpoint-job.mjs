// One-shot scheduler target. Requires audited canonical r6_audit_chain and prior package checkpoint.mjs.
import {createCheckpoint} from './checkpoint.mjs';
import {awsKmsAdapter} from './aws-kms-adapter.mjs';
export async function runCheckpointJob({pool,env=process.env,logger=console}) {
 const scope=env.R6_CHECKPOINT_SCOPE||'global';
 if(!/^[a-zA-Z0-9:_-]{1,80}$/.test(scope)) throw Error('invalid scope');
 if(!env.R6_KMS_KEY_ID||!env.AWS_REGION) throw Error('KMS configuration missing');
 const kms=awsKmsAdapter({keyId:env.R6_KMS_KEY_ID,region:env.AWS_REGION});
 const client=await pool.connect();
 let range;
 try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`r6-job:${scope}`]);
  const previous=await client.query('SELECT COALESCE(MAX(to_seq),0)::bigint AS last FROM r6_evidence_checkpoints WHERE tenant_scope=$1',[scope]);
  const last=Number(previous.rows[0].last);
  const latest=await client.query('SELECT COALESCE(MAX(seq),0)::bigint AS latest FROM r6_audit_chain WHERE scope=$1',[scope]);
  const top=Number(latest.rows[0].latest);
  if(!Number.isSafeInteger(last)||!Number.isSafeInteger(top)||top<last) throw Error('invalid audit sequence');
  if(top===last){await client.query('COMMIT');return {status:'no-new-events'};}
  range={fromSeq:last+1,toSeq:Math.min(top,last+1000)};
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}finally{client.release()}
 // NOTE: job lock is transaction-scoped; concurrent schedulers may race. Unique checkpoint range
 // protects exact duplicates, but different ranges require a serialized worker/lease in production.
 const result=await createCheckpoint({pool,kms,scope,...range});
 logger.info({event:'r6_checkpoint_created',scope,fromSeq:result.fromSeq,toSeq:result.toSeq});
 return result;
}

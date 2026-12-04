import {randomBytes,createHash} from 'node:crypto';
// db is an existing pg Pool; ownership is an existing server-side function.
export function enrollmentService({db,verifyOwnership,iosVerifier,androidVerifier}) {
 if(!db || !verifyOwnership) throw new Error('missing dependencies');
 return {
  async challenge({userId,deviceId,platform}) {
   if(!await verifyOwnership(userId,deviceId)) throw new Error('ownership denied');
   const nonce=randomBytes(32).toString('base64url');
   const {rows}=await db.query(`INSERT INTO r6_attestation_challenges(user_id,device_id,platform,purpose,nonce,expires_at)
    VALUES($1,$2,$3,'enroll',$4,now()+interval '2 minutes') RETURNING id`,[userId,deviceId,platform,nonce]);
   return {challengeId:rows[0].id,nonce};
  },
  async enroll({userId,deviceId,challengeId,platform,evidence}) {
   const client=await db.connect();
   try {
    await client.query('BEGIN');
    const {rows}=await client.query(`SELECT * FROM r6_attestation_challenges WHERE id=$1 FOR UPDATE`,[challengeId]);
    const c=rows[0];
    if(!c||c.user_id!==userId||c.device_id!==deviceId||c.platform!==platform||c.consumed_at||new Date(c.expires_at)<=new Date()) throw new Error('invalid challenge');
    if(!await verifyOwnership(userId,deviceId,client)) throw new Error('ownership denied');
    // Platform verifiers must verify evidence against c.nonce and expected app identity.
    const verified=platform==='ios' ? await iosVerifier.enroll({evidence,nonce:c.nonce,deviceId,userId}) :
      await androidVerifier.enroll({evidence,nonce:c.nonce,deviceId,userId});
    if(!verified?.verified||!verified.keyId||!verified.publicKeyPem) throw new Error('unverified enrollment');
    const existing=await client.query('SELECT device_id FROM r6_device_credentials WHERE device_id=$1 FOR UPDATE',[deviceId]);
    if(existing.rowCount) throw new Error('key replacement requires recovery');
    await client.query(`INSERT INTO r6_device_credentials(device_id,user_id,platform,key_id,public_key_pem,app_attest_counter)
      VALUES($1,$2,$3,$4,$5,$6)`,[deviceId,userId,platform,verified.keyId,verified.publicKeyPem,verified.counter||0]);
    await client.query('UPDATE r6_attestation_challenges SET consumed_at=now() WHERE id=$1',[challengeId]);
    await client.query('COMMIT'); return {enrolled:true};
   } catch(e){await client.query('ROLLBACK');throw e;} finally{client.release();}
  }
 };
}

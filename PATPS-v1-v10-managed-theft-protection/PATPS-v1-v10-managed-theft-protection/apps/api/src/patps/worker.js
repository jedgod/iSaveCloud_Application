'use strict';
async function claim(pool,workerId,limit=20){
 const c=await pool.connect();
 try{await c.query('BEGIN');
 const r=await c.query(`WITH q AS(SELECT id FROM patps_commands WHERE state='QUEUED' AND expires_at>NOW() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT $1)
 UPDATE patps_commands p SET state='LEASED',lease_owner=$2,lease_until=NOW()+INTERVAL '60 seconds',attempts=attempts+1 FROM q WHERE p.id=q.id RETURNING p.*`,[limit,workerId]);
 await c.query('COMMIT');return r.rows;
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
}
async function tick({pool,workerId,deliver}){
 const rows=await claim(pool,workerId);
 for(const row of rows){try{await deliver(row);await pool.query(`UPDATE patps_commands SET state='DELIVERED' WHERE id=$1 AND state='LEASED' AND lease_owner=$2`,[row.id,workerId])}
 catch(_){await pool.query(`UPDATE patps_commands SET state=CASE WHEN expires_at<=NOW() THEN 'EXPIRED' ELSE 'QUEUED' END,lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2`,[row.id,workerId])}}
 await pool.query(`UPDATE patps_commands SET state='EXPIRED',lease_owner=NULL,lease_until=NULL WHERE state IN('QUEUED','LEASED') AND expires_at<=NOW()`);
 await pool.query(`UPDATE patps_commands SET state='QUEUED',lease_owner=NULL,lease_until=NULL WHERE state='LEASED' AND lease_until<NOW() AND expires_at>NOW()`);
}
module.exports={claim,tick};

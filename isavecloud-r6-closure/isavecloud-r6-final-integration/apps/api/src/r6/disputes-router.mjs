import { Router } from 'express';
// Mount only behind the live API's authenticated staff authorization and fresh MFA step-up.
// The adapter must use a privileged *staff-only* DB role with SELECT on ownership disputes.
export function createDisputesRouter({pool, requireStaff, requireStepUp, audit}) {
  if (![pool,requireStaff,requireStepUp,audit].every(Boolean)) throw Error('missing security dependency');
  const router=Router();
  router.use(requireStaff, requireStepUp);
  router.get('/', async (req,res,next)=>{
    try {
      const limit=Math.min(50,Math.max(1,Number(req.query.limit)||20));
      const cursor=String(req.query.cursor||'');
      // Adapt column names against production schema fingerprint before mounting.
      const {rows}=await pool.query(`SELECT id::text, status, created_at FROM device_ownership_disputes
        WHERE ($1::text = '' OR id::text < $1) ORDER BY id DESC LIMIT $2`,[cursor,limit]);
      await audit({actorId:req.user.id,action:'DISPUTE_LIST',count:rows.length});
      res.set('Cache-Control','no-store').json({items:rows,nextCursor:rows.at(-1)?.id||null});
    } catch(e){next(e)}
  });
  router.post('/:id/actions', async(req,res,next)=>{
    const allowed=new Set(['ASSIGN','REQUEST_EVIDENCE','RESOLVE','REJECT']);
    const action=req.body?.action,reason=req.body?.reason;
    if(!allowed.has(action)||typeof reason!=='string'||reason.trim().length<10||reason.length>2000)
      return res.status(400).json({code:'INVALID_DISPUTE_ACTION'});
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const row=await client.query('SELECT id FROM device_ownership_disputes WHERE id::text=$1 FOR UPDATE',[req.params.id]);
      if(!row.rowCount){await client.query('ROLLBACK');return res.status(404).json({code:'NOT_FOUND'})}
      await client.query('INSERT INTO r6_dispute_actions(dispute_id,actor_id,action,reason) VALUES($1,$2,$3,$4)',[req.params.id,String(req.user.id),action,reason.trim()]);
      // Deliberately does not auto-transfer ownership or mutate dispute state.
      // A separate reviewed transition policy is required for that operation.
      await client.query('COMMIT');
      await audit({actorId:req.user.id,action:'DISPUTE_ACTION',disputeId:req.params.id});
      res.status(202).json({recorded:true});
    } catch(e){await client.query('ROLLBACK').catch(()=>{});next(e)} finally{client.release()}
  });
  return router;
}

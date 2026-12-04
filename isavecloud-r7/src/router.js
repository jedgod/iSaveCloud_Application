import express from 'express';
import {enqueue,pull,acknowledge} from './commands.js';
import {scoreRisk} from './risk.js';
import {newId} from './crypto.js';
import {transaction} from './commands.js';
import {appendAudit} from './audit.js';
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
export function createR7Router({pool,requireUser,requireSignedAgent,requireStepUp,rateLimit}){
 for(const [k,v] of Object.entries({pool,requireUser,requireSignedAgent,requireStepUp,rateLimit}))if(!v)throw Error('Missing R7 integration dependency: '+k);
 const r=express.Router();r.use(express.json({limit:'32kb'}));r.use(rateLimit);
 r.post('/devices/:deviceId/commands',requireUser,requireStepUp,wrap(async(req,res)=>{
 const result=await enqueue({pool,actor:req.user,deviceId:req.params.deviceId,action:req.body.action,requestKey:req.get('Idempotency-Key'),stepUp:req.stepUp,payload:req.body.payload??{}});
 res.status(202).json({id:result.id,status:result.state,expiresAt:result.expires_at});
 }));
 // R6 middleware MUST verify key ownership, attestation state, nonce and signature; it must populate req.verifiedDevice.
 r.post('/agent/commands/pull',requireSignedAgent,wrap(async(req,res)=>{
 if(!req.verifiedDevice?.deviceId)throw Object.assign(Error('Unverified device'),{status:403,code:'ATTESTATION_REQUIRED'});
 const commands=await pull({pool,deviceId:req.verifiedDevice.deviceId});res.json({commands});
 }));
 r.post('/agent/commands/:commandId/ack',requireSignedAgent,wrap(async(req,res)=>{
 if(!req.verifiedDevice?.deviceId||!req.verifiedDevice?.keyId)throw Object.assign(Error('Unverified device'),{status:403,code:'ATTESTATION_REQUIRED'});
 const out=await acknowledge({pool,deviceId:req.verifiedDevice.deviceId,commandId:req.params.commandId,receiptHash:req.body.receiptHash,verifiedKeyId:req.verifiedDevice.keyId});res.json(out);
 }));
 r.post('/agent/risk-events',requireSignedAgent,wrap(async(req,res)=>{
 const deviceId=req.verifiedDevice?.deviceId;if(!deviceId)throw Object.assign(Error('Unverified device'),{status:403,code:'ATTESTATION_REQUIRED'});
 const signals=req.body?.signals;if(!signals||typeof signals!=='object'||Array.isArray(signals))throw Object.assign(Error('Invalid signals'),{status:400,code:'INVALID_SIGNALS'});
 const risk=scoreRisk(signals);
 await transaction(pool,async c=>{
 const d=await c.query('SELECT * FROM r7.device_trust WHERE device_id=$1 FOR UPDATE',[deviceId]);if(!d.rowCount||d.rows[0].state!=='verified')throw Object.assign(Error('Untrusted device'),{status:403,code:'DEVICE_NOT_VERIFIED'});
 await c.query('INSERT INTO r7.risk_events(id,owner_id,device_id,event_type,score,signals) VALUES($1,$2,$3,$4,$5,$6)',[newId(),d.rows[0].owner_id,deviceId,'DEVICE_SIGNAL',risk.score,JSON.stringify(signals)]);
 await c.query('UPDATE r7.device_trust SET risk_score=$1,updated_at=now() WHERE device_id=$2',[risk.score,deviceId]);
 await appendAudit(c,{ownerId:d.rows[0].owner_id,type:'RISK_REPORTED',objectId:deviceId,details:{score:risk.score,reasons:risk.reasons}});
 });res.status(202).json({accepted:true});
 }));
 r.get('/devices/:deviceId/trust',requireUser,wrap(async(req,res)=>{
 const q=await pool.query('SELECT device_id,state,risk_score,attested_at,last_verified_at FROM r7.device_trust WHERE device_id=$1 AND owner_id=$2',[req.params.deviceId,req.user.id]);if(!q.rowCount)return res.status(404).json({code:'NOT_FOUND'});res.json(q.rows[0]);
 }));
 r.use((err,req,res,next)=>{if(res.headersSent)return next(err);const status=Number.isInteger(err.status)&&err.status>=400&&err.status<500?err.status:500;res.status(status).json({code:status===500?'INTERNAL_ERROR':err.code??'BAD_REQUEST',message:status===500?'Request could not be completed':'Request rejected',requestId:req.id??null});});
 return r;
}

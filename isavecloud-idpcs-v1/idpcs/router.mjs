import { randomUUID } from 'node:crypto';
export const fields = Object.freeze({monitoring:'boolean',automaticScans:'boolean',simAlerts:'boolean',offlineAlerts:'boolean',locationMonitoring:'boolean',backupEnabled:'boolean',scanFrequency:['manual','daily','weekly'],offlineMinutes:[15,30,60,1440]});
export const actions = Object.freeze({rename:'device.rename',scan:'security.scan',refresh:'device.refresh',locate:'recovery.locate',lock:'recovery.lock',lostMode:'recovery.lost',alarm:'recovery.alarm',backup:'backup.create',wipe:'recovery.wipe',remove:'device.remove'});
export function validateSettings(input){
 if(!input || typeof input!=='object'||Array.isArray(input)||!Object.keys(input).length) throw Object.assign(new Error('INVALID_SETTINGS'),{status:400});
 for(const [k,v] of Object.entries(input)){const f=Object.hasOwn(fields,k)?fields[k]:null;if(!f||(Array.isArray(f)?!f.includes(v):typeof v!==f)) throw Object.assign(new Error('INVALID_SETTINGS'),{status:400});} return input;
}
export function score(controls){
 const weights={deviceSettings:40,securityFeatures:30,userActions:20,updateStatus:10};
 let total=0;for(const [k,w] of Object.entries(weights)){const c=controls?.[k];if(!c||c.verified!==true||c.fresh!==true||!Number.isFinite(c.points)||c.points<0||c.points>w)return null;total+=c.points;}return total;
}
const fail=(status,code)=>Object.assign(new Error(code),{status});
// All adapters mandatory. No permissive defaults. Mount under existing /api.
export function createRouter({Router,db,authenticate,csrf,rateLimit,services:s}){
 for(const f of ['lockOwnedDevice','authorize','snapshot','audit','enqueuePolicy','dispatch','readPolicy','events'])if(typeof s?.[f]!=='function')throw new Error(`Missing adapter ${f}`);
 if(!Router||!db||!authenticate||!csrf||!rateLimit)throw new Error('Missing infrastructure');
 const r=Router();r.use(authenticate,rateLimit);r.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 const wrap=fn=>async(req,res,next)=>{try{await fn(req,res)}catch(e){if([400,401,403,404,409,412,422,429,501,503].includes(e.status))return res.status(e.status).json({error:/^[A-Z_]+$/.test(e.message)?e.message:'REQUEST_REJECTED'});next(e);}};
 const tx=async fn=>{const c=await db.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 const owned=async(c,req,permission)=>{const d=await s.lockOwnedDevice(c,req,req.params.id);if(!d)throw fail(404,'DEVICE_NOT_FOUND');if(!d.epoch)throw fail(503,'OWNERSHIP_EPOCH_UNAVAILABLE');await s.authorize(c,req,d,permission);return d;};
 r.get('/devices/:id/protection',wrap(async(req,res)=>{const data=await tx(async c=>{const d=await owned(c,req,'protection.read');const v=await s.snapshot(c,req,d);return {...v,securityScore:score(v.controls)};});res.json(data);}));
 r.get('/devices/:id/protection/settings',wrap(async(req,res)=>res.json(await tx(async c=>s.readPolicy(c,req,await owned(c,req,'protection.read'))))));
 r.patch('/devices/:id/protection/settings',csrf,wrap(async(req,res)=>{const patch=validateSettings(req.body?.settings);const version=req.body?.version;if(!Number.isSafeInteger(version)||version<0)throw fail(400,'INVALID_VERSION');const result=await tx(async c=>{const d=await owned(c,req,'protection.configure');await s.authorize(c,req,d,'protection.configure.sensitive',patch);const old=await c.query('SELECT version,settings FROM idpcs.policies WHERE device_id=$1 AND ownership_epoch=$2 FOR UPDATE',[d.id,d.epoch]);const current=old.rows[0];if(Number(current?.version??0)!==version)throw fail(409,'VERSION_CONFLICT');const settings={...current?.settings,...patch};const q=await c.query('INSERT INTO idpcs.policies(device_id,ownership_epoch,version,settings) VALUES($1,$2,$3,$4) ON CONFLICT(device_id,ownership_epoch) DO UPDATE SET version=EXCLUDED.version,settings=EXCLUDED.settings,updated_at=now() RETURNING version,settings',[d.id,d.epoch,version+1,JSON.stringify(settings)]);await s.enqueuePolicy(c,req,d,q.rows[0]);await s.audit(c,req,d,'PROTECTION_SETTINGS_UPDATED',{version:version+1,fields:Object.keys(patch)});return {...q.rows[0],syncStatus:'pending'};});res.json(result);}));
 r.get('/devices/:id/protection/events',wrap(async(req,res)=>res.json(await tx(async c=>s.events(c,req,await owned(c,req,'protection.read'))))));
 r.post('/devices/:id/protection/actions/:action',csrf,wrap(async(req,res)=>{const a=req.params.action;if(!Object.hasOwn(actions,a))throw fail(404,'ACTION_NOT_FOUND');const key=req.get('Idempotency-Key');if(!key||!/^[a-zA-Z0-9_-]{16,128}$/.test(key))throw fail(400,'IDEMPOTENCY_KEY_REQUIRED');const payload=req.body??{};if(a==='rename'){if(typeof payload.name!=='string'||!payload.name.trim()||payload.name.length>80||Object.keys(payload).length!==1)throw fail(400,'INVALID_NAME');}else if(Object.keys(payload).length)throw fail(400,'INVALID_ACTION_PAYLOAD');const result=await tx(async c=>{const d=await owned(c,req,actions[a]);return s.dispatch(c,req,d,{action:a,permission:actions[a],payload,key,requestId:randomUUID()});});res.status(result.pending?202:200).json(result);}));
 return r;
}

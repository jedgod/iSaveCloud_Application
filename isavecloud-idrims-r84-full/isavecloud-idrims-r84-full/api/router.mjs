import {matchDevice,normalize,categories} from './match.mjs';
// Inject existing Express Router, pg pool, auth and ownership lookup. Never trust a client-supplied owner ID.
export function createImageRouter({Router,db,authenticate,findOwnedDevice,staff,stepUp,csrf,audit}){
 const r=Router();
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 r.get('/devices/:id/image',authenticate,wrap(async(req,res)=>{
  const device=await findOwnedDevice(req,req.params.id); if(!device)return res.sendStatus(404);
  res.set('Cache-Control','private, no-store').json(await matchDevice(db,device));
 }));
 r.post('/staff/device-catalog/models',authenticate,staff,stepUp,csrf,wrap(async(req,res)=>{
  const manufacturer=normalize(req.body?.manufacturer), model=normalize(req.body?.model), category=req.body?.category;
  const aliases=[...new Set([model,...(Array.isArray(req.body?.aliases)?req.body.aliases.slice(0,50).map(normalize):[])])].filter(Boolean);
  if(!manufacturer||!model||!categories.has(category))return res.sendStatus(400);
  const c=await db.connect();try{await c.query('BEGIN');const {rows:[m]}=await c.query('INSERT INTO idrims.models(manufacturer,model,category) VALUES($1,$2,$3) RETURNING id',[manufacturer,model,category]);for(const alias of aliases)await c.query('INSERT INTO idrims.aliases(manufacturer,identifier,model_id) VALUES($1,$2,$3)',[manufacturer,alias,m.id]);await audit(c,req,'DEVICE_CATALOG_MODEL_CREATED',String(m.id));await c.query('COMMIT');res.status(201).json(m);}catch(e){await c.query('ROLLBACK');if(e.code==='23505')return res.sendStatus(409);throw e;}finally{c.release();}
 }));return r;
}

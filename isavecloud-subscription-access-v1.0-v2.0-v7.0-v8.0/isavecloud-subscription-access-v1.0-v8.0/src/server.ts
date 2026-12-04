import express from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { authorize, db, type Principal } from './access.js';
import { features, policies } from './policy.js';
const app = express(); app.disable('x-powered-by'); app.use(helmet()); app.use(express.json({limit:'32kb'}));
// Replace with the existing iSaveCloud session verifier. Never trust tenant or role headers from a browser.
export type SessionVerifier = (authorization: string|undefined) => Promise<Principal|null>;
let verifier: SessionVerifier = async () => null;
export function setSessionVerifier(v: SessionVerifier) { verifier = v; }
app.use(async (req,res,next) => { try { const p = await verifier(req.header('authorization')); if (!p) {res.status(401).json({error:'UNAUTHENTICATED'});return;} res.locals.principal=p;next(); } catch {res.status(401).json({error:'UNAUTHENTICATED'});} });
app.get('/api/subscriptions/me', async (_req,res) => { const p:Principal=res.locals.principal; const sub=await db.subscription.findUnique({where:{tenantId:p.tenantId}});res.json({subscription:sub??{plan:'free',status:'active'},features:policies[(sub?.plan && sub.plan in policies?sub.plan:'free') as keyof typeof policies]}); });
const bodySchema=z.object({feature:z.enum(features as [typeof features[number],...typeof features[number][]]),amount:z.number().int().positive().max(1000000).default(1),period:z.string().regex(/^[a-zA-Z0-9:_-]{1,80}$/).default('lifetime')}).strict();
app.post('/api/subscriptions/consume', async (req,res) => { const body=bodySchema.safeParse(req.body);if(!body.success){res.status(400).json({error:'INVALID_REQUEST'});return;}try{const result=await authorize(res.locals.principal,body.data.feature,body.data.amount,body.data.period);res.status(result.allowed?200:403).json(result);}catch{res.status(503).json({error:'ACCESS_CHECK_UNAVAILABLE'});} });
app.get('/healthz',(_req,res)=>res.json({ok:true}));
if (process.env.RUN_SERVER==='true') app.listen(Number(process.env.PORT||4080),'127.0.0.1');
export {app};

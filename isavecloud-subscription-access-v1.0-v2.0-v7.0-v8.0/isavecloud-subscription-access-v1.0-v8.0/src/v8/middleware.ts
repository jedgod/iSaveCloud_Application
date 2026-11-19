import type { RequestHandler, Response } from 'express';
import type { SessionResolver, VerifiedIdentity } from './types.js';
const identityKey=Symbol('isave-verified-identity');
type VerifiedResponse=Response & {[identityKey]?:VerifiedIdentity};
export function sessionMiddleware(resolve:SessionResolver):RequestHandler{
 return async(req,res,next)=>{
  const auth=req.header('authorization');if(!auth?.startsWith('Bearer '))return res.status(401).json({error:'UNAUTHENTICATED'});
  try{const p=await resolve(auth.slice(7));if(!p?.tenantId||!p.userId||!p.sessionId)return res.status(401).json({error:'UNAUTHENTICATED'});(res as VerifiedResponse)[identityKey]=p;next();}catch{return res.status(401).json({error:'UNAUTHENTICATED'});}
 };
}
export function verifiedIdentity(res:Response):VerifiedIdentity {const p=(res as VerifiedResponse)[identityKey];if(!p)throw Error('UNAUTHENTICATED');return p;}

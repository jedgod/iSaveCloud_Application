import { Router, raw } from 'express';
import Stripe from 'stripe';
import type { PrismaClient } from '@prisma/client';
/** Mount before express.json(). Do not accept subscription changes from the browser. */
export function verifiedStripeWebhook(deps:{stripe:Stripe; secret:string; db:PrismaClient; process:(event:Stripe.Event)=>Promise<void>}){
 const r=Router();r.post('/',raw({type:'application/json',limit:'256kb'}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body))return res.status(400).json({error:'RAW_BODY_REQUIRED'});
  let event:Stripe.Event;
  try{event=deps.stripe.webhooks.constructEvent(req.body,req.header('stripe-signature')??'',deps.secret);}catch{return res.status(400).json({error:'INVALID_SIGNATURE'});}
  try{await deps.process(event);return res.status(200).json({received:true});}catch{return res.status(503).json({error:'RETRY_LATER'});}
 });return r;
}
/** process MUST: dedupe event IDs, resolve trusted billing-account mapping, fetch current Stripe subscription, lock tenant row, update state atomically. */

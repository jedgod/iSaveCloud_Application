import express from 'express';
import { z } from 'zod';
import { db } from './access.js';
import { reconcileBillingEvent, verifyStripeSignature, type ProviderAdapter } from './billing.js';
const eventSchema=z.object({id:z.string(),type:z.string(),data:z.object({object:z.object({id:z.string().optional(),customer:z.string().optional()}).passthrough()})}).passthrough();
export function stripeWebhookRouter(adapter:ProviderAdapter, secret:string){
 const router=express.Router();
 // Mount BEFORE any global express.json() middleware.
 router.post('/stripe',express.raw({type:'application/json',limit:'256kb'}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body)||!verifyStripeSignature(req.body,req.header('stripe-signature'),secret)){res.status(400).json({error:'INVALID_SIGNATURE'});return;}
  let parsed:unknown;try{parsed=JSON.parse(req.body.toString('utf8'));}catch{res.status(400).end();return;}
  const event=eventSchema.safeParse(parsed);if(!event.success){res.status(400).end();return;}
  try{await reconcileBillingEvent(db,event.data,req.body,adapter);res.status(200).json({received:true});}
  catch{res.status(503).json({error:'RETRY_LATER'});}
 });return router;
}
